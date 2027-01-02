import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  compareConditions, methodFacts, methodPanel, outcomeFigures, resultConditions, testVersion,
  type Conditions, type ScoreRow,
} from '../src/data/benchmark-method';
import { getBenchmarks, getScoresForBenchmark } from '../src/db/pg-cache';

const now = new Date('2026-12-29T12:00:00Z');
const base = { now, staleAfterDays: 60, lastRead: { 'Epoch AI': '2026-12-29T11:00:00Z' } };
const row = (over: Partial<ScoreRow> = {}): ScoreRow => ({
  model_id: 'a', model_name: 'Sample A', source: 'Epoch AI', source_url: 'https://logs.epoch.ai/x',
  measured_at: '2026-12-01T00:00:00Z', model_version: 'sample-a_high', stderr: 1.5, ...over,
});
const known: Conditions = { source: 'T', setting: 'effort: high', testVersion: 'v1', tools: 'none', attempts: '1', tokenLimit: '100' };
const find = (groups: ReturnType<typeof methodPanel>, label: string) => groups.flatMap((g) => g.rows).find((r) => r.label === label);

// Synthetic: A answers five of ten and gets all five right; B answers all ten and gets eight right.
test('attempted and assigned accuracy stay separate', () => {
  const a = outcomeFigures({ assigned: 10, correct: 5, incorrect: 0, abstained: 5, missing: 0 });
  assert.deepEqual([a.accuracyOnAttempted, a.accuracyOnAssigned, a.coverage], [1, 0.5, 0.5]);
  const b = outcomeFigures({ assigned: 10, correct: 8, incorrect: 2, abstained: 0, missing: 0 });
  assert.deepEqual([b.accuracyOnAttempted, b.accuracyOnAssigned, b.coverage], [0.8, 0.8, 1]);
});

test('the panel shows both bases with their denominators', () => {
  const groups = methodPanel({ ...base, benchmarkId: 'x', scores: [], counts: { assigned: 10, correct: 5, incorrect: 0, abstained: 5, missing: 0 } });
  assert.deepEqual(find(groups, 'Right out of attempted'), { label: 'Right out of attempted', value: '100%', note: '5 of 5' });
  assert.deepEqual(find(groups, 'Right out of all set'), { label: 'Right out of all set', value: '50%', note: '5 of 10' });
  assert.equal(find(groups, 'Share attempted')!.value, '50%');
});

test('no attempts gives no accuracy on attempted questions, but a true zero on assigned ones', () => {
  const none = outcomeFigures({ assigned: 10, correct: 0, incorrect: 0, abstained: 10, missing: 0 });
  assert.deepEqual([none.accuracyOnAttempted, none.accuracyOnAssigned, none.coverage], [null, 0, 0]);
});

test('missing outcomes are not skips: counts are observed and final figures stay unknown', () => {
  const counts = { assigned: 10, correct: 5, incorrect: 0, abstained: 2, missing: 3 };
  const partial = outcomeFigures(counts);
  assert.deepEqual([partial.coverage, partial.accuracyOnAttempted, partial.accuracyOnAssigned], [null, null, null]);
  const groups = methodPanel({ ...base, benchmarkId: 'x', scores: [], counts });
  assert.match(find(groups, 'Outcomes observed so far')!.value!, /2 skipped, 3 with no result recorded/);
  assert.equal(find(groups, 'Share attempted')!.value, null);
});

test('counts that do not add up, are not whole, or carry extra fields are refused', () => {
  const good = { assigned: 10, correct: 5, incorrect: 5, abstained: 0, missing: 0 };
  for (const bad of [{ ...good, assigned: 11 }, { ...good, correct: 5.5, incorrect: 4.5 }, { ...good, correct: -1, incorrect: 11 }, { ...good, correct: NaN }]) {
    assert.throws(() => outcomeFigures(bad));
  }
  assert.throws(() => outcomeFigures({ ...good, answers: ['private'] } as never), /totals only/);
});

test('different conditions are not comparable, and the reason is named', () => {
  for (const [key, value] of [['source', 'U'], ['setting', 'effort: low'], ['testVersion', 'v2'], ['tools', 'Python'], ['attempts', '5'], ['tokenLimit', '200']] as const) {
    const result = compareConditions(known, { ...known, [key]: value });
    assert.equal(result.verdict, 'not-comparable', key);
    assert.equal(result.title, 'Not comparable');
    assert.ok(result.reasons[0].includes(value), key);
  }
});

test('two unknowns never count as a match', () => {
  for (const key of Object.keys(known) as (keyof Conditions)[]) {
    assert.equal(compareConditions({ ...known, [key]: null }, { ...known, [key]: null }).verdict, 'unknown', key);
    assert.equal(compareConditions({ ...known, [key]: null }, known).verdict, 'unknown', key);
  }
  assert.equal(compareConditions(known, { ...known }).verdict, 'same-conditions');
});

test('settings and test versions are read only where the source states them', () => {
  const conditions = resultConditions(row({ model_version: 'sample-a-20260101' }), methodFacts('gpqa-diamond'));
  assert.deepEqual([conditions.setting, conditions.testVersion, conditions.tools], [null, null, null]);
  assert.equal(testVersion('https://benchmarks.duellab.org/releases/gb2-20261228-8388d4fb72d2/leaderboard/overall.json#x'), 'gb2-20261228-8388d4fb72d2');
  assert.equal(testVersion('https://example.com/releases/v9/x'), null);
});

test('test dates, read dates and stale results are kept apart', () => {
  const groups = methodPanel({ ...base, benchmarkId: 'x', scores: [row(), row({ measured_at: '2026-01-05T00:00:00Z' }), row({ measured_at: null })] });
  const dates = find(groups, 'Dates given for results')!;
  assert.equal(dates.value, '5 Jan 2026 to 1 Dec 2026; 1 undated');
  assert.equal(dates.note, '1 of 3 results is more than 60 days old.');
  const reported = methodPanel({ ...base, benchmarkId: 'x', scores: [row(), row({ source: 'Some Lab' })] });
  assert.equal(find(reported, 'Dates given for results')!.note, '1 comes from a lab report and carries the report’s date; when the test ran is unknown.');
  assert.equal(find(groups, 'When we last read the source')!.value, 'Epoch AI: 29 Dec 2026');
  assert.equal(find(groups, 'Test published or revised')!.value, null);
});

test('every benchmark gets all four groups, and nothing measured is claimed for cost or calibration', () => {
  for (const { id } of getBenchmarks()) {
    const scores = getScoresForBenchmark(id);
    const groups = methodPanel({ ...base, benchmarkId: id, scores });
    assert.deepEqual(groups.map((g) => g.title), ['Calibration', 'Robustness', 'Cost', 'Comparison limits'], id);
    assert.ok(groups[2].rows.every((r) => r.value === null), `${id} cost`);
    assert.equal(find(groups, 'Match between confidence and results')!.value, null, id);
    assert.equal(find(groups, 'Score on reworded or altered questions')!.value, null, id);
    if (!scores.length) assert.equal(find(groups, 'Where the results come from')!.value, null, id);
    for (const r of groups.flatMap((g) => g.rows)) assert.notEqual(r.value, '', `${id} ${r.label}`);
  }
});

test('every stated fact still matches the description on the benchmark page', () => {
  const page = readFileSync('src/pages/benchmarks/[id].astro', 'utf8');
  const entry = (id: string) => page.slice(page.indexOf(`'${id}': {`), page.indexOf('\n  },', page.indexOf(`'${id}': {`)));
  assert.match(entry('frontiermath-tiers-1-3-v2'), /295 problems[\s\S]*run Python[\s\S]*right or wrong/);
  assert.match(entry('frontiermath-tier-4-v2'), /43 exceptionally[\s\S]*run Python[\s\S]*right or wrong/);
  assert.match(entry('simpleqa-verified'), /1,000 short[\s\S]*grading model marks/);
  assert.match(entry('ebr-bench'), /two that count[\s\S]*better of those two[\s\S]*21 objectives/);
});
