import { getAllModelIds, getBenchmarkById, getScoresForBenchmark } from '../db/pg-cache';
import { effortLabel } from './benchmark-freshness';

/** One model's result in one category. Every value carries its own source link and date. */
export interface CategoryResult {
  model: string;
  /** Page on this site, when the model has one. */
  modelId: string | null;
  rank: number;
  score: number;
  sourceUrl: string;
  date: string;
  detail: string | null;
}

export interface Category {
  id: string;
  label: string;
  test: string;
  results: CategoryResult[];
}

export const EPOCH_CATEGORIES = [
  ['swe-bench-verified', 'Coding'],
  ['frontiermath-tiers-1-3-v2', 'Hard maths'],
  ['frontiermath-tier-4-v2', 'Research maths'],
  ['gpqa-diamond', 'Science'],
  ['simpleqa-verified', 'Facts'],
  ['ebr-bench', 'Learning a new game'],
] as const;

/** Equal scores share a place, and the next place is skipped: 1, 1, 3. */
export function placeByScore<T extends { score: number }>(rows: T[]): (T & { rank: number })[] {
  const sorted = [...rows].sort((a, b) => b.score - a.score);
  return sorted.map((row) => ({ ...row, rank: sorted.findIndex((other) => other.score === row.score) + 1 }));
}

export function getEpochCategories(): Category[] {
  const withPage = new Set(getAllModelIds());
  return EPOCH_CATEGORIES.map(([id, label]) => ({
    id,
    label,
    test: getBenchmarkById(id)?.name ?? id,
    results: placeByScore(
      getScoresForBenchmark(id).filter((row) => row.source === 'Epoch AI' && row.source_url && row.measured_at),
    ).map((row) => ({
      model: row.model_name,
      modelId: withPage.has(row.model_id) ? row.model_id : null,
      rank: row.rank,
      score: row.score,
      sourceUrl: row.source_url!,
      date: row.measured_at!.slice(0, 10),
      detail: [row.stderr != null ? `±${row.stderr.toFixed(1)}` : null, effortLabel(row.model_version)].filter(Boolean).join(', ') || null,
    })),
  }));
}
