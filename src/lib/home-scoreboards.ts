/**
 * The homepage scoreboards (hub #618).
 *
 * Each board asks one plain question and shows one outside test as its source
 * published it. Nothing here blends, averages, estimates or carries a score
 * forward: a row is one model, one test, one dated run. A question we hold no
 * current test for is named in one line under the boards, with no score.
 * A row needs a possible score, a date, and a named source with a link.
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
  measured_at?: string | null;
  model_version?: string | null;
}

export interface ScoreboardDefinition {
  id: 'facts' | 'hardest';
  question: string;
  /** The one outside test this board shows. */
  benchmarkId: string;
  test: string;
  /** How to read the board. Left off when the board is empty. */
  note: string;
  link: { path: string; label: string };
  /** Epoch AI's readable page for the test, used for every Epoch row. Its stored links open a data download or a log viewer. */
  epochPage: string;
}

export const SCOREBOARDS: ScoreboardDefinition[] = [
  {
    id: 'facts',
    question: 'Does it get basic facts right?',
    benchmarkId: 'simpleqa-verified',
    test: 'SimpleQA Verified: 1,000 short factual questions. Higher is better, out of 100.',
    note: 'A higher score means more right answers on this test. Still check any fact that matters.',
    link: { path: 'benchmarks/simpleqa-verified/', label: 'About this test' },
    epochPage: 'https://epoch.ai/benchmarks/simple-qa-verified',
  },
  {
    id: 'hardest',
    question: 'How does it do on the hardest problems?',
    benchmarkId: 'frontiermath-tier-4-v2',
    // Epoch AI: 43 problems, two of them public, and scores come from the private set.
    test: 'FrontierMath Tier 4: 41 private research-level maths problems. Higher is better, out of 100.',
    note: 'One answer moves a score by more than two points, so don’t choose between close scores. OpenAI funded this test and has access to part of it.',
    link: { path: 'benchmarks/frontiermath-tier-4-v2/', label: 'About this test' },
    epochPage: 'https://epoch.ai/benchmarks/frontiermath-tier-4-v2',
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
  /** The stored evidence link. */
  sourceUrl: string;
  /** Where a reader goes to check the score. */
  readableUrl: string;
  measuredAt: string;
}

export interface Scoreboard extends Omit<ScoreboardDefinition, 'note'> {
  note: string | null;
  rows: ScoreboardRow[];
  /** How many models have a run inside the window, including those not shown. One run per model. */
  measuredCount: number;
  source: string | null;
}

/** Scores are printed to one decimal place, so rank them that way too: two rows that look equal share a rank. */
const shown = (score: number) => Number(score.toFixed(1));

/** One run per model: from its newest date, the best score. The page tells readers this. */
function newestPerModel(scores: ScoreRow[]): ScoreRow[] {
  const newest = new Map<string, ScoreRow>();
  for (const row of scores) {
    const held = newest.get(row.model_id);
    if (!held || compareRuns(row, held) > 0) newest.set(row.model_id, row);
  }
  return [...newest.values()];
}

const isWebLink = (url: string | null) => URL.canParse(url ?? '') && new URL(url!).protocol === 'https:';
/** The day in London, because that is the day the page prints. */
const londonDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });
const day = (row: ScoreRow) => londonDay.format(new Date(row.measured_at!));

/** Later day first, then higher score. The rest only make the pick the same every time. */
function compareRuns(a: ScoreRow, b: ScoreRow): number {
  return day(a).localeCompare(day(b)) || a.score - b.score
    || (a.model_version ?? '').localeCompare(b.model_version ?? '') || a.source_url!.localeCompare(b.source_url!)
    || Date.parse(a.measured_at!) - Date.parse(b.measured_at!) || a.source!.localeCompare(b.source!);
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
      return row.benchmark_id === definition.benchmarkId
        && Number.isFinite(row.score) && row.score >= 0 && row.score <= 100
        && Boolean(row.source?.trim()) && isWebLink(row.source_url)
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
      sourceUrl: row.source_url!,
      readableUrl: /(^|\.)epoch\.ai$/.test(new URL(row.source_url!).hostname) ? definition.epochPage : row.source_url!,
      measuredAt: row.measured_at!,
    }));
    return {
      ...definition,
      note: rows.length > 0 ? definition.note : null,
      rows,
      measuredCount: current.length,
      source: [...new Set(top.map((row) => row.source))].join(' and ') || null,
    };
  });
}
