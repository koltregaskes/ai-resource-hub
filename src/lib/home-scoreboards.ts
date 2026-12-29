/**
 * The homepage scoreboards (hub #618).
 *
 * Each board asks one plain question and shows one outside test as its source
 * published it. Nothing here blends, averages, estimates or carries a score
 * forward: a row is one model, one test, one dated run. A question we hold no
 * current test for is named in one line under the boards, with no score.
 */
import { effortLabel } from '../data/benchmark-freshness';
import { COMPOSITE_MEASUREMENT_MAX_AGE_DAYS } from '../data/benchmark-provenance';

export const SCOREBOARD_MAX_AGE_DAYS = COMPOSITE_MEASUREMENT_MAX_AGE_DAYS;
export const SCOREBOARD_ROWS = 5;

export interface ScoreRow {
  model_id: string;
  model_name: string;
  provider_name: string;
  benchmark_id: string;
  score: number;
  source: string | null;
  source_url: string | null;
  measured_at: string | null;
  model_version?: string | null;
}

export interface ScoreboardDefinition {
  id: 'facts' | 'hardest';
  question: string;
  /** The one outside test this board shows. */
  benchmarkId: string;
  test: string;
  /** What to do with the board. */
  note: string;
  link: { path: string; label: string };
}

export const SCOREBOARDS: ScoreboardDefinition[] = [
  {
    id: 'facts',
    question: 'Does it get basic facts right?',
    benchmarkId: 'simpleqa-verified',
    test: 'SimpleQA Verified: 1,000 short factual questions. Higher is better, out of 100.',
    note: 'Start near the top of this list if you ask for facts and won’t check every answer.',
    link: { path: 'benchmarks/simpleqa-verified/', label: 'About this test' },
  },
  {
    id: 'hardest',
    question: 'How does it do on the hardest problems?',
    benchmarkId: 'frontiermath-tier-4-v2',
    // Epoch AI: 43 problems, two of them public, and scores come from the private set.
    test: 'FrontierMath Tier 4: 41 private research-level maths problems. Higher is better, out of 100.',
    note: 'One answer moves a score by more than two points, so don’t choose between close scores. OpenAI funded this test and has access to part of it.',
    link: { path: 'benchmarks/frontiermath-tier-4-v2/', label: 'About this test' },
  },
];

/** Questions we want to answer and hold no current test for. Shown as one line, never as an empty board. */
export const QUESTIONS_WITHOUT_A_SCORE = [
  'what a finished job costs in money and time',
  'whether answers match their sources',
];

export interface ScoreboardRow {
  rank: number;
  tied: boolean;
  modelId: string;
  modelName: string;
  providerName: string;
  score: number;
  effort: string | null;
  sourceUrl: string | null;
  measuredAt: string;
}

export interface Scoreboard extends ScoreboardDefinition {
  rows: ScoreboardRow[];
  /** How many models have a run inside the window, including those not shown. One run per model. */
  measuredCount: number;
  source: string | null;
  oldestShown: string | null;
  newestShown: string | null;
}

/** Scores are printed to one decimal place, so rank them that way too: two rows that look equal share a rank. */
const shown = (score: number) => Number(score.toFixed(1));

/** The newest run for each model. On the same date the higher score wins. */
function newestPerModel(scores: ScoreRow[]): ScoreRow[] {
  const newest = new Map<string, ScoreRow>();
  for (const row of scores) {
    const held = newest.get(row.model_id);
    const later = held ? Date.parse(row.measured_at!) - Date.parse(held.measured_at!) : 1;
    if (!held || later > 0 || (later === 0 && row.score > held.score)) newest.set(row.model_id, row);
  }
  return [...newest.values()];
}

/** "effort: xhigh" as a reader would say it. */
function plainEffort(modelVersion: string | null | undefined): string | null {
  const label = effortLabel(modelVersion);
  const level = /^effort: (.+)$/.exec(label ?? '')?.[1];
  if (!level) return label;
  return `${({ max: 'maximum', xhigh: 'extra-high' } as Record<string, string>)[level] ?? level} effort`;
}

export function buildScoreboards(scores: ScoreRow[], now: Date, definitions = SCOREBOARDS): Scoreboard[] {
  const earliest = now.getTime() - SCOREBOARD_MAX_AGE_DAYS * 86_400_000;
  return definitions.map((definition) => {
    const current = newestPerModel(scores.filter((row) => {
      const measured = Date.parse(row.measured_at ?? '');
      return row.benchmark_id === definition.benchmarkId && Number.isFinite(row.score)
        && measured >= earliest && measured <= now.getTime();
    })).sort((a, b) => shown(b.score) - shown(a.score) || a.model_id.localeCompare(b.model_id));
    const rankOf = (row: ScoreRow) => current.filter((other) => shown(other.score) > shown(row.score)).length + 1;
    // Everyone level with the last place shown is included, so a tie is never cut in half.
    const top = current.filter((row) => rankOf(row) <= SCOREBOARD_ROWS);
    const rows = top.map((row): ScoreboardRow => ({
      rank: rankOf(row),
      tied: current.filter((other) => shown(other.score) === shown(row.score)).length > 1,
      modelId: row.model_id,
      modelName: row.model_name,
      providerName: row.provider_name,
      score: row.score,
      effort: plainEffort(row.model_version),
      sourceUrl: row.source_url,
      measuredAt: row.measured_at!,
    }));
    const dates = rows.map((row) => row.measuredAt).sort();
    return {
      ...definition,
      rows,
      measuredCount: current.length,
      source: [...new Set(top.map((row) => row.source).filter(Boolean))].join(' and ') || null,
      oldestShown: dates[0] ?? null,
      newestShown: dates.at(-1) ?? null,
    };
  });
}
