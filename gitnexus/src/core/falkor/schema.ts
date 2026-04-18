export { NODE_TABLES, REL_TABLE_NAME, REL_TYPES, EMBEDDING_TABLE_NAME } from 'gitnexus-shared';
export type { NodeTableName, RelType } from 'gitnexus-shared';

export const INDEX_QUERIES: string[] = [
  'CREATE INDEX FOR (n:File) ON (n.id)',
  'CREATE INDEX FOR (n:File) ON (n.filePath)',
  'CREATE INDEX FOR (n:Folder) ON (n.id)',
  'CREATE INDEX FOR (n:Folder) ON (n.filePath)',
  'CREATE INDEX FOR (n:Function) ON (n.id)',
  'CREATE INDEX FOR (n:Function) ON (n.name)',
  'CREATE INDEX FOR (n:Function) ON (n.filePath)',
  'CREATE INDEX FOR (n:Class) ON (n.id)',
  'CREATE INDEX FOR (n:Class) ON (n.name)',
  'CREATE INDEX FOR (n:Class) ON (n.filePath)',
  'CREATE INDEX FOR (n:Interface) ON (n.id)',
  'CREATE INDEX FOR (n:Interface) ON (n.name)',
  'CREATE INDEX FOR (n:Method) ON (n.id)',
  'CREATE INDEX FOR (n:Method) ON (n.name)',
  'CREATE INDEX FOR (n:CodeElement) ON (n.id)',
  'CREATE INDEX FOR (n:CodeElement) ON (n.name)',
  'CREATE INDEX FOR (n:Community) ON (n.id)',
  'CREATE INDEX FOR (n:Community) ON (n.heuristicLabel)',
  'CREATE INDEX FOR (n:Process) ON (n.id)',
  'CREATE INDEX FOR (n:Process) ON (n.heuristicLabel)',
  'CREATE INDEX FOR (n:Route) ON (n.id)',
  'CREATE INDEX FOR (n:Route) ON (n.name)',
  'CREATE INDEX FOR (n:Tool) ON (n.id)',
  'CREATE INDEX FOR (n:Tool) ON (n.name)',
  'CREATE INDEX FOR ()-[r:CodeRelation]-() ON (r.type)',
];

export const EMBEDDING_DIMS = 384;
