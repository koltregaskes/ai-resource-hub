export const UNDER_BUDGET = 5;

export const modelFilters = [
  { id: 'all', label: 'All models' },
  { id: 'budget', label: 'Under $5/1M' },
  { id: 'open', label: 'Open Weights Only' },
] as const;

export type ModelFilter = typeof modelFilters[number]['id'];

export interface RouterModel {
  id: string;
  name: string;
  provider: string;
  open: boolean;
  price: { blended: number; source: string; date: string } | null;
}

export interface RouterResult {
  model: RouterModel;
  score: number;
  source: string;
  url: string;
  date: string;
  note: string;
  independent: boolean;
}

export interface RouterBenchmark {
  id: string;
  name: string;
  min: number;
  max: number;
  higher: boolean;
  results: RouterResult[];
}

export interface RouterTask {
  id: string;
  name: string;
  description: string;
  benchmarks: RouterBenchmark[];
}

const meetsBudget = (model: RouterModel) => model.price !== null && model.price.blended < UNDER_BUDGET;

export function rankTask(task: RouterTask, filter: ModelFilter) {
  const models = new Map<string, {
    model: RouterModel;
    points: number;
    evidence: Array<{ benchmark: RouterBenchmark; result: RouterResult }>;
  }>();
  const benchmarks = task.benchmarks.map((benchmark) => {
    const eligible = benchmark.results.filter(({ model }) =>
      (task.id !== 'value' || model.open || meetsBudget(model))
      && (filter !== 'budget' || meetsBudget(model))
      && (filter !== 'open' || model.open));
    for (const result of eligible) {
      const range = benchmark.max - benchmark.min;
      const points = 100 * (benchmark.higher ? result.score - benchmark.min : benchmark.max - result.score) / range;
      const entry = models.get(result.model.id) ?? { model: result.model, points: 0, evidence: [] };
      entry.points += points;
      entry.evidence.push({ benchmark, result });
      models.set(result.model.id, entry);
    }
    const ordered = eligible.sort((a, b) => Number(b.independent) - Number(a.independent)
      || (benchmark.higher ? b.score - a.score : a.score - b.score)
      || a.model.name.localeCompare(b.model.name));
    const first = ordered[0];
    return {
      benchmark,
      leaders: first ? ordered.filter((row) => row.score === first.score && row.independent === first.independent) : [],
      count: ordered.length,
    };
  });
  const populated = benchmarks.filter(({ count }) => count > 0).length;
  const rankings = [...models.values()].map(({ model, points, evidence }) => ({
    model,
    evidence,
    index: points / populated,
    independent: evidence.filter(({ result }) => result.independent).length,
  })).sort((a, b) => b.index - a.index || b.independent - a.independent || a.model.name.localeCompare(b.model.name));
  return { benchmarks, populated, rankings };
}

export type TaskRanking = ReturnType<typeof rankTask>;
export const evidenceTier = (row: RouterResult) => row.independent ? 'Independent Verified' : 'Vendor Reported';
export const scoreLabel = (row: RouterResult, benchmark: RouterBenchmark) =>
  `${Number(row.score.toFixed(2))} / ${benchmark.max}`;
export const blendedLabel = (price: NonNullable<RouterModel['price']>) =>
  `$${Number(price.blended.toFixed(4)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}/1M`;
