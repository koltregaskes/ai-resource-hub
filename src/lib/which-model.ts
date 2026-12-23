export const UNDER_BUDGET = 5;
export const VALUE_PRICE_CEILING = 6;
export const VALUE_MINIMUM_SCORE = 80;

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
  /** What the test measures, and the test owner's own page, when known. */
  about?: string;
  home?: string;
  /** Independent scores left out because the Hub has not verified the model yet. */
  heldBack?: number[];
  results: RouterResult[];
}

export interface RouterTask {
  id: string;
  name: string;
  description: string;
  /** Where to send a visitor when this task has no eligible results. */
  nearest?: { id: string; why: string };
  benchmarks: RouterBenchmark[];
}

const meetsBudget = (model: RouterModel) => model.price !== null && model.price.blended < UNDER_BUDGET;

export function normalisedScore(result: RouterResult, benchmark: RouterBenchmark) {
  const distance = benchmark.higher ? result.score - benchmark.min : benchmark.max - result.score;
  return 100 * distance / (benchmark.max - benchmark.min);
}

export function rankTask(task: RouterTask, filter: ModelFilter) {
  const valueModels = new Set<string>();
  if (task.id === 'value') {
    for (const benchmark of task.benchmarks) {
      for (const result of benchmark.results) {
        const { model } = result;
        if (result.independent && (model.open || (model.price && model.price.blended <= VALUE_PRICE_CEILING
          && normalisedScore(result, benchmark) >= VALUE_MINIMUM_SCORE))) valueModels.add(model.id);
      }
    }
  }

  type Evidence = { benchmark: RouterBenchmark; result: RouterResult; normalised: number };
  const models = new Map<string, Evidence[]>();
  const benchmarks = task.benchmarks.map((benchmark) => {
    const eligible = benchmark.results.filter(({ model, independent }) =>
      (task.id !== 'value' || (independent && valueModels.has(model.id)))
      && (filter !== 'budget' || meetsBudget(model))
      && (filter !== 'open' || model.open));
    for (const result of eligible) {
      const evidence = models.get(result.model.id) ?? [];
      evidence.push({ benchmark, result, normalised: normalisedScore(result, benchmark) });
      models.set(result.model.id, evidence);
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
  const rankings = [...models.values()].map((evidence) => {
    evidence.sort((a, b) => Number(b.result.independent) - Number(a.result.independent) || b.normalised - a.normalised);
    const best = evidence[0];
    return { model: best.result.model, best, evidence, independent: evidence.filter(({ result }) => result.independent).length };
  }).sort((a, b) => Number(b.best.result.independent) - Number(a.best.result.independent)
    || b.best.normalised - a.best.normalised || b.independent - a.independent || a.model.name.localeCompare(b.model.name));
  return { benchmarks, populated, rankings };
}

export type TaskRanking = ReturnType<typeof rankTask>;
export const evidenceTier = (row: RouterResult) => row.independent ? 'Independent Verified' : 'Vendor Reported';
export const scoreLabel = (row: RouterResult, benchmark: RouterBenchmark) =>
  `${Number(row.score.toFixed(2))} / ${benchmark.max}`;
export const blendedLabel = (price: NonNullable<RouterModel['price']>) =>
  `$${Number(price.blended.toFixed(4)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}/1M`;
