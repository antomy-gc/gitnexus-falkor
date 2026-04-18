import fs from 'fs/promises';
import path from 'path';
import os from 'os';
import type { RepoMetaData } from '../core/falkor/falkor-adapter.js';

const getFalkor = () => import('../core/falkor/falkor-adapter.js');

export interface RepoMeta {
  repoPath: string;
  lastCommit: string;
  indexedAt: string;
  stats?: {
    files?: number;
    nodes?: number;
    edges?: number;
    communities?: number;
    processes?: number;
    embeddings?: number;
  };
}

export interface IndexedRepo {
  repoPath: string;
  storagePath: string;
  metaPath: string;
  meta: RepoMeta;
}

export interface RegistryEntry {
  name: string;
  path: string;
  storagePath: string;
  indexedAt: string;
  lastCommit: string;
  stats?: RepoMeta['stats'];
}

const repoIdFromPath = (repoPath: string): string => path.basename(path.resolve(repoPath));

const toRepoMeta = (d: RepoMetaData): RepoMeta => ({
  repoPath: d.repoPath,
  lastCommit: d.lastCommit,
  indexedAt: d.indexedAt,
  stats: {
    files: d.files,
    nodes: d.nodes,
    edges: d.edges,
    communities: d.communities,
    processes: d.processes,
    embeddings: d.embeddings,
  },
});

const toMetaData = (meta: RepoMeta): RepoMetaData => ({
  repoPath: meta.repoPath,
  lastCommit: meta.lastCommit,
  indexedAt: meta.indexedAt,
  files: meta.stats?.files,
  nodes: meta.stats?.nodes,
  edges: meta.stats?.edges,
  communities: meta.stats?.communities,
  processes: meta.stats?.processes,
  embeddings: meta.stats?.embeddings,
});

const ensureFalkor = async () => {
  const { isFalkorReady, initFalkor } = await getFalkor();
  if (!isFalkorReady()) await initFalkor();
};

// kept for callers that still reference it (e.g. AGENTS.md generation)
export const getStoragePath = (repoPath: string): string =>
  path.join(path.resolve(repoPath), '.gitnexus');

export const getStoragePaths = (repoPath: string) => {
  const storagePath = getStoragePath(repoPath);
  return { storagePath, metaPath: path.join(storagePath, 'meta.json') };
};

export const loadMeta = async (_storagePath: string): Promise<RepoMeta | null> => {
  await ensureFalkor();
  const repoId = path.basename(path.dirname(_storagePath));
  const { loadRepoMeta } = await getFalkor();
  const data = await loadRepoMeta(repoId);
  return data ? toRepoMeta(data) : null;
};

export const loadMetaByRepoId = async (repoId: string): Promise<RepoMeta | null> => {
  await ensureFalkor();
  const { loadRepoMeta } = await getFalkor();
  const data = await loadRepoMeta(repoId);
  return data ? toRepoMeta(data) : null;
};

export const saveMeta = async (_storagePath: string, meta: RepoMeta): Promise<void> => {
  await ensureFalkor();
  const repoId = path.basename(path.dirname(_storagePath));
  const { saveRepoMeta } = await getFalkor();
  await saveRepoMeta(repoId, toMetaData(meta));
};

export const saveMetaByRepoId = async (repoId: string, meta: RepoMeta): Promise<void> => {
  await ensureFalkor();
  const { saveRepoMeta } = await getFalkor();
  await saveRepoMeta(repoId, toMetaData(meta));
};

export const hasIndex = async (repoPath: string): Promise<boolean> => {
  await ensureFalkor();
  const repoId = repoIdFromPath(repoPath);
  const { loadRepoMeta } = await getFalkor();
  const data = await loadRepoMeta(repoId);
  return data !== null;
};

export const loadRepo = async (repoPath: string): Promise<IndexedRepo | null> => {
  await ensureFalkor();
  const repoId = repoIdFromPath(repoPath);
  const { loadRepoMeta } = await getFalkor();
  const data = await loadRepoMeta(repoId);
  if (!data) return null;
  const storagePath = getStoragePath(repoPath);
  return {
    repoPath: path.resolve(repoPath),
    storagePath,
    metaPath: path.join(storagePath, 'meta.json'),
    meta: toRepoMeta(data),
  };
};

export const findRepo = async (startPath: string): Promise<IndexedRepo | null> => {
  await ensureFalkor();
  let current = path.resolve(startPath);
  const root = path.parse(current).root;
  const { listRepoMetas } = await getFalkor();
  const metas = await listRepoMetas();
  const byPath = new Map(metas.map((m) => [path.resolve(m.meta.repoPath), m]));

  while (current !== root) {
    const match = byPath.get(current);
    if (match) {
      return {
        repoPath: current,
        storagePath: getStoragePath(current),
        metaPath: path.join(getStoragePath(current), 'meta.json'),
        meta: toRepoMeta(match.meta),
      };
    }
    current = path.dirname(current);
  }
  return null;
};

// no-op: FalkorDB fork doesn't write .gitnexus/ into repos
export const addToGitignore = async (_repoPath: string): Promise<void> => {};

export const getGlobalDir = (): string => path.join(os.homedir(), '.gitnexus');
export const getGlobalRegistryPath = (): string => path.join(getGlobalDir(), 'registry.json');

export const readRegistry = async (): Promise<RegistryEntry[]> => {
  return listRegisteredRepos();
};

export const registerRepo = async (repoPath: string, meta: RepoMeta): Promise<void> => {
  await ensureFalkor();
  const repoId = repoIdFromPath(repoPath);
  const { saveRepoMeta } = await getFalkor();
  await saveRepoMeta(repoId, toMetaData(meta));
};

export const unregisterRepo = async (repoPath: string): Promise<void> => {
  await ensureFalkor();
  const repoId = repoIdFromPath(repoPath);
  const { deleteRepoGraph } = await getFalkor();
  await deleteRepoGraph(repoId);
};

export const listRegisteredRepos = async (_opts?: {
  validate?: boolean;
}): Promise<RegistryEntry[]> => {
  await ensureFalkor();
  const { listRepoMetas } = await getFalkor();
  const metas = await listRepoMetas();
  return metas.map(({ repoId, meta }) => ({
    name: repoId,
    path: meta.repoPath,
    storagePath: getStoragePath(meta.repoPath),
    indexedAt: meta.indexedAt,
    lastCommit: meta.lastCommit,
    stats: {
      files: meta.files,
      nodes: meta.nodes,
      edges: meta.edges,
      communities: meta.communities,
      processes: meta.processes,
      embeddings: meta.embeddings,
    },
  }));
};

export interface CLIConfig {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  provider?: 'openai' | 'openrouter' | 'azure' | 'custom' | 'cursor';
  cursorModel?: string;
  apiVersion?: string;
  isReasoningModel?: boolean;
}

export const getGlobalConfigPath = (): string => path.join(getGlobalDir(), 'config.json');

export const loadCLIConfig = async (): Promise<CLIConfig> => {
  try {
    const raw = await fs.readFile(getGlobalConfigPath(), 'utf-8');
    return JSON.parse(raw) as CLIConfig;
  } catch {
    return {};
  }
};

export const saveCLIConfig = async (config: CLIConfig): Promise<void> => {
  const dir = getGlobalDir();
  await fs.mkdir(dir, { recursive: true });
  const configPath = getGlobalConfigPath();
  await fs.writeFile(configPath, JSON.stringify(config, null, 2), 'utf-8');
  if (process.platform !== 'win32') {
    try {
      await fs.chmod(configPath, 0o600);
    } catch {}
  }
};
