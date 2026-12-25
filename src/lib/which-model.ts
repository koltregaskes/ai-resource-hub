/** One price ceiling for the budget filter and the value picks, in blended USD per 1M tokens. */
export const PRICE_CEILING = 5;
export const VALUE_MINIMUM_SCORE = 80;
/** A result older than this is labelled old beside the model's name. */
export const OLD_AFTER_DAYS = 90;

export const modelFilters = [
  { id: 'all', label: 'All models' },
  { id: 'budget', label: `Under $${PRICE_CEILING}/1M` },
  { id: 'open', label: 'Open weights' },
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
  /** Exact model version the source tested, including any effort or thinking-budget suffix. */
  modelVersion?: string;
  /** One standard error, on the same scale as the score. */
  stderr?: number;
  /** Set when the result is older than OLD_AFTER_DAYS at evaluation time. */
  old?: boolean;
  /** Verified models released after this result that have no score on this test. */
  newer?: number;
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

const meetsBudget = (model: RouterModel) => model.price !== null && model.price.blended < PRICE_CEILING;

export function normalisedScore(result: RouterResult, benchmark: RouterBenchmark) {
  const distance = benchmark.higher ? result.score - benchmark.min : benchmark.max - result.score;
  return 100 * distance / (benchmark.max - benchmark.min);
}

const isValueResult = (result: RouterResult, benchmark: RouterBenchmark) =>
  result.independent && (result.model.open || (meetsBudget(result.model)
    && normalisedScore(result, benchmark) >= VALUE_MINIMUM_SCORE));

/**
 * Ranks each test on its own. Scores from different tests do not compare, so no
 * list or value check here spans more than one test. Tests keep the task's order, closest first.
 */
export function rankTask(task: RouterTask, filter: ModelFilter) {
  const models = new Set<string>();
  const benchmarks = task.benchmarks.map((benchmark) => {
    const better = (a: number, b: number) => benchmark.higher ? b - a : a - b;
    const eligible = benchmark.results.filter((result) =>
      (task.id !== 'value' || isValueResult(result, benchmark))
      && (filter !== 'budget' || meetsBudget(result.model))
      && (filter !== 'open' || result.model.open))
      .sort((a, b) => better(a.score, b.score) || b.date.localeCompare(a.date) || a.model.name.localeCompare(b.model.name));
    for (const { model } of eligible) models.add(model.id);
    // Independent runs are ranked. Maker reports rank only when a test has nothing else.
    const anyIndependent = eligible.some(({ independent }) => independent);
    const ordered = eligible.filter(({ independent }) => independent === anyIndependent);
    const ranked = ordered.map((result) => ({
      result, rank: ordered.findIndex(({ score }) => score === result.score) + 1,
    }));
    return {
      benchmark,
      ranked,
      reported: anyIndependent ? eligible.filter(({ independent }) => !independent) : [],
      leaders: ranked.filter(({ rank }) => rank === 1).map(({ result }) => result),
      count: eligible.length,
    };
  });
  const populated = benchmarks.filter(({ count }) => count > 0).length;
  // Names the pool when it is narrower than every verified model, so "#1" is never read as overall.
  const limit = filter === 'budget' ? `under $${PRICE_CEILING}/1M` : filter === 'open' ? 'open-weight'
    : task.id === 'value' ? 'value pick' : '';
  return { benchmarks, populated, modelCount: models.size, limit };
}

export type TaskRanking = ReturnType<typeof rankTask>;
export type TestRanking = TaskRanking['benchmarks'][number];
/** Never cuts through a #1 tie when more models share the top score than the default slice. */
export const shownRows = ({ ranked, leaders }: TestRanking, position: number) =>
  ranked.slice(0, Math.max(position === 0 ? 5 : 3, leaders.length));
export const evidenceTier = (row: RouterResult) => row.independent ? 'Independent Verified' : 'Vendor Reported';
export const sourceLinkLabel = (row: RouterResult) =>
  `${row.source} ${row.url.includes('.zip#') ? '(data file)' : 'result'}`;
export const scoreLabel = (row: RouterResult, benchmark: RouterBenchmark) =>
  `${Number(row.score.toFixed(2))} / ${benchmark.max}`;
export const blendedLabel = (price: NonNullable<RouterModel['price']>) =>
  `$${Number(price.blended.toFixed(4)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}/1M`;

export const monthLabel = (date: string) =>
  new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(date));

export function isOldDate(date: string, now = new Date()) {
  const parsed = Date.parse(date);
  return Number.isFinite(parsed) && now.getTime() - parsed > OLD_AFTER_DAYS * 86_400_000;
}

export function formatOldWarning(date: string, newer = 0) {
  const suffix = newer === 1 ? ' 1 model released since has no score here.'
    : newer > 0 ? ` ${newer} models released since have no score here.` : '';
  return `This result is from ${monthLabel(date)}.${suffix}`;
}

/** Said in full beside the leader when its result is old. */
export function oldWarning(row: RouterResult, now?: Date) {
  const old = now ? isOldDate(row.date, now) : (row.old ?? isOldDate(row.date));
  return old ? formatOldWarning(row.date, row.newer) : '';
}

/** Independent scores that beat the leader but belong to models the Hub has not verified. */
export function heldAbove({ benchmark, leaders }: TestRanking) {
  const best = leaders[0];
  if (!best?.independent) return 0;
  return (benchmark.heldBack ?? []).filter((score) => benchmark.higher ? score > best.score : score < best.score).length;
}

export const heldWarning = (held: number) => held === 0 ? ''
  : held === 1 ? '1 model we have not verified scores higher.'
  : `${held} models we have not verified score higher.`;
