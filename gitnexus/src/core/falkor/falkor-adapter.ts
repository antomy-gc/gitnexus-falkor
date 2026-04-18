import { FalkorDB } from 'falkordb';
import fs from 'fs/promises';
import path from 'path';
import type { GraphNode } from 'gitnexus-shared';
import type { KnowledgeGraph } from '../graph/types.js';
import { INDEX_QUERIES, EMBEDDING_TABLE_NAME } from './schema.js';

export interface FalkorConfig {
  host: string;
  port: number;
  password?: string;
  username?: string;
}

const DEFAULT_CONFIG: FalkorConfig = { host: 'localhost', port: 6379 };
const BATCH_SIZE = 500;

let falkorDb: FalkorDB | null = null;
let currentConfig: FalkorConfig | null = null;

const mapResultSet = (result: any): Record<string, any>[] => {
  if (!result || !result.data || result.data.length === 0) return [];
  const firstRow = result.data[0];
  if (typeof firstRow === 'object' && !Array.isArray(firstRow)) {
    return result.data as Record<string, any>[];
  }
  const headers: string[] = (result.headers ?? []).map((h: any) =>
    typeof h === 'object' ? h.name : String(h),
  );
  return result.data.map((row: any[]) => {
    const obj: Record<string, any> = {};
    headers.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj;
  });
};

export const initFalkor = async (cfg?: Partial<FalkorConfig>): Promise<void> => {
  const config: FalkorConfig = { ...DEFAULT_CONFIG, ...cfg };
  if (falkorDb && currentConfig) {
    const same =
      currentConfig.host === config.host &&
      currentConfig.port === config.port &&
      currentConfig.password === config.password;
    if (same) return;
    await closeFalkor();
  }
  falkorDb = await FalkorDB.connect({
    socket: { host: config.host, port: config.port },
    ...(config.password ? { password: config.password } : {}),
    ...(config.username ? { username: config.username } : {}),
  });
  currentConfig = config;
};

export const closeFalkor = async (): Promise<void> => {
  if (falkorDb) {
    try {
      await falkorDb.close();
    } catch {}
    falkorDb = null;
    currentConfig = null;
  }
};

export const isFalkorReady = (): boolean => falkorDb !== null;

export const getGraph = (repoId: string) => {
  if (!falkorDb) throw new Error('FalkorDB not initialized — call initFalkor() first');
  return falkorDb.selectGraph(repoId);
};

export const executeQuery = async (
  repoId: string,
  cypher: string,
): Promise<Record<string, any>[]> => {
  const graph = getGraph(repoId);
  const result = await graph.query(cypher);
  return mapResultSet(result);
};

export const executeParameterized = async (
  repoId: string,
  cypher: string,
  params: Record<string, any>,
): Promise<Record<string, any>[]> => {
  const graph = getGraph(repoId);
  const result = await graph.query(cypher, { params });
  return mapResultSet(result);
};

export type FalkorProgressCallback = (message: string) => void;

const isBinaryContent = (content: string): boolean => {
  if (!content || content.length === 0) return false;
  const sample = content.slice(0, 1000);
  let nonPrintable = 0;
  for (let i = 0; i < sample.length; i++) {
    const code = sample.charCodeAt(i);
    if (code < 9 || (code > 13 && code < 32) || code === 127) nonPrintable++;
  }
  return nonPrintable / sample.length > 0.1;
};

class FileContentCache {
  private cache = new Map<string, string>();
  private accessOrder: string[] = [];
  private maxSize: number;
  private repoPath: string;

  constructor(repoPath: string, maxSize: number = 3000) {
    this.repoPath = repoPath;
    this.maxSize = maxSize;
  }

  async get(relativePath: string): Promise<string> {
    if (!relativePath) return '';
    const cached = this.cache.get(relativePath);
    if (cached !== undefined) {
      const idx = this.accessOrder.indexOf(relativePath);
      if (idx !== -1) {
        this.accessOrder.splice(idx, 1);
        this.accessOrder.push(relativePath);
      }
      return cached;
    }
    try {
      const fullPath = path.join(this.repoPath, relativePath);
      const content = await fs.readFile(fullPath, 'utf-8');
      this.set(relativePath, content);
      return content;
    } catch {
      this.set(relativePath, '');
      return '';
    }
  }

  private set(key: string, value: string) {
    if (this.cache.size >= this.maxSize) {
      const oldest = this.accessOrder.shift();
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(key, value);
    this.accessOrder.push(key);
  }
}

const extractContent = async (node: GraphNode, contentCache: FileContentCache): Promise<string> => {
  const filePath = node.properties.filePath;
  const content = await contentCache.get(filePath);
  if (!content) return '';
  if (node.label === 'Folder') return '';
  if (isBinaryContent(content)) return '';

  if (node.label === 'File') {
    const MAX_FILE_CONTENT = 10000;
    return content.length > MAX_FILE_CONTENT
      ? content.slice(0, MAX_FILE_CONTENT) + '\n... [truncated]'
      : content;
  }

  const startLine = node.properties.startLine;
  const endLine = node.properties.endLine;
  if (startLine === undefined || endLine === undefined) return '';

  const lines = content.split('\n');
  const start = Math.max(0, startLine - 2);
  const end = Math.min(lines.length - 1, endLine + 2);
  const snippet = lines.slice(start, end + 1).join('\n');
  const MAX_SNIPPET = 5000;
  return snippet.length > MAX_SNIPPET
    ? snippet.slice(0, MAX_SNIPPET) + '\n... [truncated]'
    : snippet;
};

export const loadGraphToFalkor = async (
  knowledgeGraph: KnowledgeGraph,
  repoId: string,
  repoPath: string,
  _storagePath: string,
  onProgress?: FalkorProgressCallback,
): Promise<void> => {
  const graph = getGraph(repoId);

  onProgress?.('Deleting existing graph...');
  try {
    await graph.delete();
  } catch {}

  const cleanProps = (obj: Record<string, any>): Record<string, any> => {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined && v !== null) out[k] = v;
    }
    return out;
  };

  const contentCache = new FileContentCache(repoPath);
  const CONTENT_LABELS = new Set(['File', 'Function', 'Class', 'Method', 'Interface', 'Struct']);

  const nodesByLabel = new Map<string, Array<Record<string, any>>>();
  const nodes: GraphNode[] = [];
  knowledgeGraph.forEachNode((node) => nodes.push(node));

  for (const node of nodes) {
    const label = node.label as string;
    if (!nodesByLabel.has(label)) nodesByLabel.set(label, []);
    const props = cleanProps({ id: node.id, ...(node.properties as Record<string, any>) });
    if (CONTENT_LABELS.has(label)) {
      const content = await extractContent(node, contentCache);
      if (content) props.content = content;
    }
    nodesByLabel.get(label)!.push(props);
  }

  let nodeCount = 0;
  const totalNodes = knowledgeGraph.nodeCount;

  for (const [label, nodes] of nodesByLabel) {
    for (let i = 0; i < nodes.length; i += BATCH_SIZE) {
      const batch = nodes.slice(i, i + BATCH_SIZE);
      const cypher = `UNWIND $nodes AS n CREATE (:\`${label}\` {id: n.id, name: n.name, filePath: n.filePath, startLine: n.startLine, endLine: n.endLine, isExported: n.isExported, content: n.content, description: n.description, heuristicLabel: n.heuristicLabel, cohesion: n.cohesion, symbolCount: n.symbolCount, processType: n.processType, stepCount: n.stepCount, communities: n.communities, entryPointId: n.entryPointId, terminalId: n.terminalId, parameterCount: n.parameterCount, returnType: n.returnType, declaredType: n.declaredType, visibility: n.visibility, isStatic: n.isStatic, isAsync: n.isAsync, responseKeys: n.responseKeys, middleware: n.middleware, level: n.level, isReadonly: n.isReadonly, isAbstract: n.isAbstract})`;
      await graph.query(cypher, { params: { nodes: batch } });
      nodeCount += batch.length;
      onProgress?.(`Loaded ${nodeCount}/${totalNodes} nodes...`);
    }
  }

  onProgress?.('Creating indexes...');
  for (const indexQuery of INDEX_QUERIES) {
    try {
      await graph.query(indexQuery);
    } catch {}
  }

  const rels: Array<Record<string, any>> = [];
  knowledgeGraph.forEachRelationship((rel) => {
    const entry: Record<string, any> = {
      id: rel.id,
      sourceId: rel.sourceId,
      targetId: rel.targetId,
      type: rel.type,
      confidence: rel.confidence ?? 1.0,
      reason: rel.reason ?? '',
    };
    if (rel.step != null) entry.step = rel.step;
    rels.push(entry);
  });

  let relCount = 0;
  for (let i = 0; i < rels.length; i += BATCH_SIZE) {
    const batch = rels.slice(i, i + BATCH_SIZE);
    const cypher = `UNWIND $rels AS r MATCH (a {id: r.sourceId}), (b {id: r.targetId}) CREATE (a)-[:CodeRelation {id: r.id, type: r.type, confidence: r.confidence, reason: r.reason}]->(b)`;
    await graph.query(cypher, { params: { rels: batch } });
    relCount += batch.length;
    onProgress?.(`Loaded ${relCount}/${rels.length} relationships...`);
  }

  onProgress?.('Graph loaded successfully');
};

export const insertNodeToFalkor = async (
  repoId: string,
  node: { id: string; label: string; properties: Record<string, any> },
): Promise<void> => {
  const graph = getGraph(repoId);
  const props = { id: node.id, ...node.properties };
  await graph.query(`CREATE (:\`${node.label}\` $props)`, { params: { props } });
};

export const batchInsertNodesToFalkor = async (
  repoId: string,
  nodes: Array<{ id: string; label: string; properties: Record<string, any> }>,
): Promise<void> => {
  if (nodes.length === 0) return;
  const byLabel = new Map<string, Array<Record<string, any>>>();
  for (const n of nodes) {
    if (!byLabel.has(n.label)) byLabel.set(n.label, []);
    byLabel.get(n.label)!.push({ id: n.id, ...n.properties });
  }
  for (const [label, batch] of byLabel) {
    for (let i = 0; i < batch.length; i += BATCH_SIZE) {
      const slice = batch.slice(i, i + BATCH_SIZE);
      await getGraph(repoId).query(
        `UNWIND $nodes AS n CREATE (:\`${label}\` {id: n.id, name: n.name, filePath: n.filePath})`,
        { params: { nodes: slice } },
      );
    }
  }
};

export const deleteNodesForFile = async (repoId: string, filePath: string): Promise<void> => {
  await getGraph(repoId).query('MATCH (n {filePath: $filePath}) DETACH DELETE n', {
    params: { filePath },
  });
};

export const getFalkorStats = async (repoId: string): Promise<{ nodes: number; edges: number }> => {
  const graph = getGraph(repoId);
  const nodeResult = await graph.query('MATCH (n) RETURN count(n) AS cnt');
  const edgeResult = await graph.query('MATCH ()-[r]->() RETURN count(r) AS cnt');
  const nodeRows = mapResultSet(nodeResult);
  const edgeRows = mapResultSet(edgeResult);
  return { nodes: Number(nodeRows[0]?.cnt ?? 0), edges: Number(edgeRows[0]?.cnt ?? 0) };
};

export const createFTSIndex = async (
  repoId: string,
  label: string,
  ...props: string[]
): Promise<void> => {
  const propsArg = props.map((p) => `'${p}'`).join(', ');
  try {
    await getGraph(repoId).query(`CALL db.idx.fulltext.createNodeIndex('${label}', ${propsArg})`);
  } catch {}
};

export const queryFTS = async (
  repoId: string,
  label: string,
  query: string,
  limit = 20,
): Promise<Record<string, any>[]> => {
  const result = await getGraph(repoId).query(
    `CALL db.idx.fulltext.queryNodes('${label}', $q) YIELD node, score RETURN node.filePath AS filePath, node.name AS name, score LIMIT ${limit}`,
    { params: { q: query } },
  );
  return mapResultSet(result);
};

export const dropFTSIndex = async (repoId: string, label: string): Promise<void> => {
  try {
    await getGraph(repoId).query(`CALL db.idx.fulltext.drop('${label}')`);
  } catch {}
};

export const loadCachedEmbeddings = async (
  repoId: string,
): Promise<{
  embeddingNodeIds: Set<string>;
  embeddings: Array<{ nodeId: string; embedding: number[] }>;
}> => {
  try {
    const graph = getGraph(repoId);
    const result = await graph.query(
      `MATCH (e:\`${EMBEDDING_TABLE_NAME}\`) RETURN e.nodeId AS nodeId, e.embedding AS embedding`,
    );
    const rows = mapResultSet(result);
    const embeddingNodeIds = new Set<string>();
    const embeddings: Array<{ nodeId: string; embedding: number[] }> = [];
    for (const row of rows) {
      const nodeId = String(row.nodeId ?? '');
      if (!nodeId || !Array.isArray(row.embedding)) continue;
      embeddingNodeIds.add(nodeId);
      embeddings.push({ nodeId, embedding: row.embedding as number[] });
    }
    return { embeddingNodeIds, embeddings };
  } catch {
    return { embeddingNodeIds: new Set(), embeddings: [] };
  }
};

export const batchInsertEmbeddings = async (
  repoId: string,
  embeddings: Array<{ nodeId: string; embedding: number[]; model?: string; dimensions?: number }>,
): Promise<void> => {
  if (embeddings.length === 0) return;
  const graph = getGraph(repoId);
  for (let i = 0; i < embeddings.length; i += BATCH_SIZE) {
    const batch = embeddings.slice(i, i + BATCH_SIZE);
    await graph.query(
      `UNWIND $rows AS r CREATE (:\`${EMBEDDING_TABLE_NAME}\` {nodeId: r.nodeId, embedding: r.embedding, model: r.model, dimensions: r.dimensions})`,
      { params: { rows: batch } },
    );
  }
};

const WRITE_PATTERN =
  /^\s*(CREATE|MERGE|SET|DELETE|REMOVE|DETACH|DROP|LOAD\s+CSV|UNWIND\s+.*\s+CREATE|CALL\s+db\.idx)/i;

export const isWriteQuery = (cypher: string): boolean => WRITE_PATTERN.test(cypher);

// ─── RepoMeta in FalkorDB ─────────────────────────────────────────────

export interface RepoMetaData {
  repoPath: string;
  lastCommit: string;
  indexedAt: string;
  files?: number;
  nodes?: number;
  edges?: number;
  communities?: number;
  processes?: number;
  embeddings?: number;
}

export const saveRepoMeta = async (repoId: string, meta: RepoMetaData): Promise<void> => {
  const graph = getGraph(repoId);
  await graph.query('MATCH (m:RepoMeta) DELETE m');
  await graph.query(
    `CREATE (:RepoMeta {
      repoPath: $repoPath, lastCommit: $lastCommit, indexedAt: $indexedAt,
      files: $files, nodes: $nodes, edges: $edges,
      communities: $communities, processes: $processes, embeddings: $embeddings
    })`,
    {
      params: {
        repoPath: meta.repoPath,
        lastCommit: meta.lastCommit,
        indexedAt: meta.indexedAt,
        files: meta.files ?? 0,
        nodes: meta.nodes ?? 0,
        edges: meta.edges ?? 0,
        communities: meta.communities ?? 0,
        processes: meta.processes ?? 0,
        embeddings: meta.embeddings ?? 0,
      },
    },
  );
};

export const loadRepoMeta = async (repoId: string): Promise<RepoMetaData | null> => {
  try {
    const graph = getGraph(repoId);
    const result = await graph.query(
      'MATCH (m:RepoMeta) RETURN m.repoPath AS repoPath, m.lastCommit AS lastCommit, m.indexedAt AS indexedAt, m.files AS files, m.nodes AS nodes, m.edges AS edges, m.communities AS communities, m.processes AS processes, m.embeddings AS embeddings LIMIT 1',
    );
    const rows = mapResultSet(result);
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      repoPath: String(r.repoPath ?? ''),
      lastCommit: String(r.lastCommit ?? ''),
      indexedAt: String(r.indexedAt ?? ''),
      files: Number(r.files ?? 0),
      nodes: Number(r.nodes ?? 0),
      edges: Number(r.edges ?? 0),
      communities: Number(r.communities ?? 0),
      processes: Number(r.processes ?? 0),
      embeddings: Number(r.embeddings ?? 0),
    };
  } catch {
    return null;
  }
};

export const listGraphs = async (): Promise<string[]> => {
  if (!falkorDb) return [];
  try {
    return await falkorDb.list();
  } catch {
    return [];
  }
};

export const listRepoMetas = async (): Promise<Array<{ repoId: string; meta: RepoMetaData }>> => {
  const graphNames = await listGraphs();
  const results: Array<{ repoId: string; meta: RepoMetaData }> = [];
  for (const graphName of graphNames) {
    const meta = await loadRepoMeta(graphName);
    if (meta) results.push({ repoId: graphName, meta });
  }
  return results;
};

export const deleteRepoGraph = async (repoId: string): Promise<void> => {
  try {
    const graph = getGraph(repoId);
    await graph.delete();
  } catch {}
};
