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
    test: 'FrontierMath Tier 4: 43 research-level maths problems. Higher is better, out of 100.',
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
  /** How many models have a run inside the window, including those not shown. */
  measuredCount: number;
  source: string | null;
  oldestShown: string | null;
  newestShown: string | null;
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
    const current = scores
      .filter((row) => {
        const measured = Date.parse(row.measured_at ?? '');
        return row.benchmark_id === definition.benchmarkId && Number.isFinite(row.score)
          && measured >= earliest && measured <= now.getTime();
      })
      .sort((a, b) => b.score - a.score || (a.model_id < b.model_id ? -1 : 1));
    const rows = current.slice(0, SCOREBOARD_ROWS).map((row): ScoreboardRow => ({
      rank: current.filter((other) => other.score > row.score).length + 1,
      tied: current.filter((other) => other.score === row.score).length > 1,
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
      source: current[0]?.source ?? null,
      oldestShown: dates[0] ?? null,
      newestShown: dates.at(-1) ?? null,
    };
  });
}
