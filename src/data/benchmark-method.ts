import { effortLabel } from './benchmark-freshness';

/**
 * What we know about how a benchmark was run. `null` always means "we don't know"
 * and is shown as "Unknown". Never fill a gap with a guess, a zero or a similar test's value.
 */
export interface MethodFacts {
  questions: string | null;
  tools: string | null;
  attempts: string | null;
  tokenLimit: string | null;
  scoring: string | null;
}

const NOTHING_KNOWN: MethodFacts = { questions: null, tools: null, attempts: null, tokenLimit: null, scoring: null };

/** Only facts already published in the description on the same benchmark page. */
const DESCRIBED_FACTS: Record<string, Partial<MethodFacts>> = {
  'frontiermath-tiers-1-3-v2': { questions: '295', tools: 'The model can run Python', scoring: 'Each answer is right or wrong' },
  'frontiermath-tier-4-v2': { questions: '43', tools: 'The model can run Python', scoring: 'Each answer is right or wrong' },
  'simpleqa-verified': { questions: '1,000', scoring: 'A grading model marks each answer' },
  'ebr-bench': { attempts: 'Two scored playthroughs per sample; the better one counts', scoring: 'Share of 21 objectives met' },
};

export function methodFacts(benchmarkId: string): MethodFacts {
  return { ...NOTHING_KNOWN, ...DESCRIBED_FACTS[benchmarkId] };
}

export interface ScoreRow {
  model_id: string;
  model_name: string;
  source: string | null;
  source_url: string | null;
  measured_at?: string | null;
  model_version?: string | null;
  stderr?: number | null;
}

/** The recorded conditions of one result. Two results compare only if these are known and equal. */
export interface Conditions {
  source: string | null;
  setting: string | null;
  testVersion: string | null;
  tools: string | null;
  attempts: string | null;
  tokenLimit: string | null;
}

/** DuelLab and Ship Sense put their release in the result link. Other links carry no version. */
export function testVersion(sourceUrl: string | null | undefined): string | null {
  const url = sourceUrl ?? '';
  return /^https:\/\/benchmarks\.duellab\.org\/releases\/([^/]+)\//.exec(url)?.[1]
    ?? /^https:\/\/raw\.githubusercontent\.com\/dkships\/ship-sense\/[^#]*#([^/]+)\//.exec(url)?.[1]
    ?? null;
}

export function resultConditions(row: ScoreRow, facts: MethodFacts): Conditions {
  return {
    source: row.source?.trim() || null,
    setting: effortLabel(row.model_version),
    testVersion: testVersion(row.source_url),
    tools: facts.tools,
    attempts: facts.attempts,
    tokenLimit: facts.tokenLimit,
  };
}

const CONDITION_NAMES: Record<keyof Conditions, string> = {
  source: 'source',
  setting: 'model setting',
  testVersion: 'test version',
  tools: 'tools allowed',
  attempts: 'attempts per question',
  tokenLimit: 'token limit',
};

export interface Comparison {
  verdict: 'not-comparable' | 'unknown' | 'same-conditions';
  title: string;
  reasons: string[];
}

export function compareConditions(a: Conditions, b: Conditions): Comparison {
  const keys = Object.keys(CONDITION_NAMES) as (keyof Conditions)[];
  const different = keys.filter((key) => a[key] !== null && b[key] !== null && a[key] !== b[key]);
  if (different.length) {
    return {
      verdict: 'not-comparable',
      title: 'Not comparable',
      reasons: different.map((key) => `Different ${CONDITION_NAMES[key]}: ${a[key]} and ${b[key]}.`),
    };
  }
  const missing = keys.filter((key) => a[key] === null || b[key] === null);
  if (missing.length) {
    return {
      verdict: 'unknown',
      title: 'Unknown whether these compare',
      reasons: [`Not recorded for both: ${missing.map((key) => CONDITION_NAMES[key]).join(', ')}.`],
    };
  }
  return {
    verdict: 'same-conditions',
    title: 'Same recorded conditions',
    reasons: ['This does not show that the gap between the scores is meaningful.'],
  };
}

/** Totals only. Extra fields are refused so questions, answers or raw runs can't be passed through. */
export interface OutcomeCounts {
  assigned: number;
  correct: number;
  incorrect: number;
  abstained: number;
  missing: number;
}

const COUNT_KEYS = ['abstained', 'assigned', 'correct', 'incorrect', 'missing'];

export function outcomeFigures(counts: OutcomeCounts) {
  if (Object.keys(counts).sort().join() !== COUNT_KEYS.join()) throw new Error('Outcome counts must be totals only');
  const { assigned, correct, incorrect, abstained, missing } = counts;
  if (![assigned, correct, incorrect, abstained, missing].every((n) => Number.isSafeInteger(n) && n >= 0)) {
    throw new Error('Outcome counts must be whole numbers of zero or more');
  }
  if (correct + incorrect + abstained + missing !== assigned) throw new Error('Outcome counts must add up to the questions set');
  const attempted = correct + incorrect;
  const complete = missing === 0 && assigned > 0;
  return {
    attempted,
    complete,
    coverage: complete ? attempted / assigned : null,
    accuracyOnAttempted: complete && attempted > 0 ? correct / attempted : null,
    accuracyOnAssigned: complete ? correct / assigned : null,
  };
}

export interface PanelRow { label: string; value: string | null; note?: string }
export interface PanelGroup { title: string; rows: PanelRow[]; note?: string }

export interface PanelInput {
  benchmarkId: string;
  scores: ScoreRow[];
  now: Date;
  staleAfterDays: number;
  /** Sources we read directly, with the last successful read. */
  lastRead: Record<string, string | null>;
  counts?: OutcomeCounts;
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const day = (value: string) => date.format(new Date(value));
const percent = (value: number | null) => (value === null ? null : `${Number((value * 100).toFixed(1))}%`);

function tally(values: (string | null)[], missing: string): string | null {
  if (values.every((value) => value === null)) return null;
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value ?? missing, (counts.get(value ?? missing) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([value, n]) => `${value} (${n})`).join(', ');
}

export function methodPanel({ benchmarkId, scores, now, staleAfterDays, lastRead, counts }: PanelInput): PanelGroup[] {
  const facts = methodFacts(benchmarkId);
  const described = 'From the description on this page. Not checked again against the test’s own paper.';
  const row = (label: string, value: string | null, note?: string): PanelRow => ({ label, value, ...(value !== null && note ? { note } : {}) });

  const conditions = scores.map((score) => resultConditions(score, facts));
  const withError = scores.filter((score) => score.stderr != null).length;
  const dates = scores.map((score) => score.measured_at).filter((value): value is string => Number.isFinite(Date.parse(value ?? ''))).sort();
  const old = dates.filter((value) => now.getTime() - Date.parse(value) > staleAfterDays * 86_400_000).length;
  const undated = scores.length - dates.length;
  // A source we don't read directly is a lab's own report, so its date is the report's date.
  const reported = scores.filter((score) => !Object.hasOwn(lastRead, score.source ?? '')).length;
  const dateNotes = [
    old ? `${old} of ${plural(scores.length, 'result')} ${old === 1 ? 'is' : 'are'} more than ${staleAfterDays} days old.` : '',
    reported ? `${reported} ${reported === 1 ? 'comes from a lab report and carries' : 'come from lab reports and carry'} the report’s date; when the test ran is unknown.` : '',
  ].filter(Boolean).join(' ');
  const sources = [...new Set(scores.map((score) => score.source ?? 'Source not named'))].sort();
  const reads = sources.map((source) => `${source}: ${lastRead[source] ? day(lastRead[source]!) : 'unknown'}`);

  const figures = counts ? outcomeFigures(counts) : null;
  const outcomes: PanelRow[] = counts && figures
    ? [
        row('Questions set', String(counts.assigned)),
        row(figures.complete ? 'Outcomes' : 'Outcomes observed so far',
          `${counts.correct} right, ${counts.incorrect} wrong, ${counts.abstained} skipped, ${counts.missing} with no result recorded`),
        row('Share attempted', percent(figures.coverage)),
        row('Right out of attempted', percent(figures.accuracyOnAttempted), `${counts.correct} of ${figures.attempted}`),
        row('Right out of all set', percent(figures.accuracyOnAssigned), `${counts.correct} of ${counts.assigned}`),
      ]
    : [
        row('Questions set', facts.questions, described),
        row('Questions skipped or missing', null),
        row('Right out of attempted', null),
      ];

  return [
    {
      title: 'Calibration',
      note: 'Does the model know when it is likely to be wrong?',
      rows: [row('Match between confidence and results', null), ...outcomes, row('How answers are marked', facts.scoring, described)],
    },
    {
      title: 'Robustness',
      note: 'Would the score hold if the test changed slightly?',
      rows: [
        row('Score on reworded or altered questions', null),
        row('Sampling error', withError ? `Given for ${withError} of ${plural(scores.length, 'score')}` : null, 'Shown as ± beside the score. It is one standard error.'),
        row('Attempts per question', facts.attempts, described),
      ],
    },
    {
      title: 'Cost',
      note: 'A model’s token price is not the cost of a task, so we don’t use it here.',
      rows: [row('Cost per task', null), row('Cost per right answer', null), row('Time per task', null)],
    },
    {
      title: 'Comparison limits',
      note: 'What has to match before two scores can be compared.',
      rows: [
        row('Where the results come from', tally(conditions.map((c) => c.source), 'not named')),
        row('Model setting', tally(conditions.map((c) => c.setting), 'not stated')),
        row('Test version', tally(conditions.map((c) => c.testVersion), 'not stated')),
        row('Tools allowed', facts.tools, described),
        row('Token limit', facts.tokenLimit),
        row('Dates given for results', dates.length
          ? `${dates[0].slice(0, 10) === dates.at(-1)!.slice(0, 10) ? day(dates[0]) : `${day(dates[0])} to ${day(dates.at(-1)!)}`}${undated ? `; ${undated} undated` : ''}`
          : null, dateNotes || undefined),
        row('When we last read the source', reads.some((read) => !read.endsWith(': unknown')) ? reads.join('; ') : null),
        row('Test published or revised', null),
      ],
    },
  ];
}
