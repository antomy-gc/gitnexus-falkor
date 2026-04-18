import { queryFTS } from '../falkor/falkor-adapter.js';

export interface BM25SearchResult {
  filePath: string;
  score: number;
  rank: number;
}

export const searchFTSFromFalkor = async (
  repoId: string,
  query: string,
  limit: number = 20,
): Promise<BM25SearchResult[]> => {
  const labels = ['File', 'Function', 'Class', 'Method', 'Interface'];
  const allResults = await Promise.allSettled(
    labels.map((label) => queryFTS(repoId, label, query, limit)),
  );
  const merged = new Map<string, { filePath: string; score: number }>();
  for (const result of allResults) {
    if (result.status !== 'fulfilled') continue;
    for (const row of result.value) {
      const filePath = row.filePath || '';
      const score = typeof row.score === 'number' ? row.score : parseFloat(row.score) || 0;
      if (!filePath) continue;
      const existing = merged.get(filePath);
      if (existing) {
        existing.score += score;
      } else {
        merged.set(filePath, { filePath, score });
      }
    }
  }
  return Array.from(merged.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r, index) => ({ filePath: r.filePath, score: r.score, rank: index + 1 }));
};
