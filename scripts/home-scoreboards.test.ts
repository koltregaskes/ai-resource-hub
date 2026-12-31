import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildScoreboards, QUESTIONS_WITHOUT_A_SCORE, SCOREBOARDS, SCOREBOARD_ROWS, type ScoreRow } from '../src/lib/home-scoreboards';
import { getBenchmarkScores } from '../src/db/queries';

const NOW = new Date('2027-03-10T12:00:00Z');
const run = (model: string, score: number, measured_at: string | null, extra: Partial<ScoreRow> = {}): ScoreRow => ({
  model_id: model, model_name: model, provider_name: 'Sample Lab', benchmark_id: 'simpleqa-verified', score,
  source: 'Sample source', source_url: 'https://source.example/run', measured_at, ...extra,
});
const facts = (rows: ScoreRow[]) => buildScoreboards(rows, NOW).find((board) => board.id === 'facts')!;

test('a run older than 60 days, undated or dated ahead is left out, not carried forward', () => {
  const board = facts([
    run('fresh', 60, '2027-03-01T00:00:00Z'),
    run('stale', 99, '2027-01-01T00:00:00Z'),
    run('undated', 98, null),
    run('future', 97, '2027-03-11T00:00:00Z'),
  ]);
  assert.deepEqual(board.rows.map((row) => row.modelId), ['fresh']);
});

test('a run counts up to exactly 60 days, and no longer', () => {
  const board = facts([run('just-in', 60, '2027-01-09T12:00:00Z'), run('just-out', 99, '2027-01-09T11:59:59Z')]);
  assert.deepEqual(board.rows.map((row) => row.modelId), ['just-in']);
});

test('an empty board gives no advice and names no source', () => {
  for (const board of buildScoreboards([], NOW)) assert.deepEqual([board.rows, board.note, board.source], [[], null, null]);
  assert.ok(facts([run('a', 90, '2027-03-01T00:00:00Z')]).note);
});

test('a score outside 0 to 100 never ranks, and a real zero does', () => {
  const date = '2027-03-01T00:00:00Z';
  const board = facts([run('too-high', 940, date), run('below', -1, date), run('broken', Number.NaN, date), run('real', 94, date), run('zero', 0, date)]);
  assert.deepEqual(board.rows.map(({ modelId, rank }) => [modelId, rank]), [['real', 1], ['zero', 2]]);
  assert.equal(board.measuredCount, 2);
});

test('a score with no named source or no link never ranks', () => {
  const date = '2027-03-01T00:00:00Z';
  const board = facts([
    run('sourced', 80, date), run('no-name', 99, date, { source: null }), run('blank-name', 98, date, { source: ' ' }),
    run('no-link', 97, date, { source_url: null }), run('bad-link', 96, date, { source_url: 'javascript:alert(1)' }), run('broken-link', 95, date, { source_url: 'https://' }),
  ]);
  assert.deepEqual([board.rows.map((row) => row.modelId), board.source], [['sourced'], 'Sample source']);
});

test('scores are shown as published, equal scores share a rank, and other tests never mix in', () => {
  const board = facts([
    run('b', 90, '2027-03-02T00:00:00Z', { model_version: 'b_max' }), run('a', 90, '2027-03-01T00:00:00Z'), run('c', 80.25, '2027-03-03T00:00:00Z'),
    run('other', 100, '2027-03-03T00:00:00Z', { benchmark_id: 'frontiermath-tier-4-v2' }),
  ]);
  assert.deepEqual(board.rows.map(({ modelId, rank, tied, score }) => [modelId, rank, tied, score]),
    [['a', 1, true, 90], ['b', 1, true, 90], ['c', 3, false, 80.25]]);
  assert.equal(board.rows[1].effort, 'maximum effort');
});

test('each model appears once, with its newest run', () => {
  const board = facts([run('a', 95, '2027-03-01T00:00:00Z'), run('a', 70, '2027-03-05T00:00:00Z'), run('b', 80, '2027-03-02T00:00:00Z')]);
  assert.deepEqual(board.rows.map(({ modelId, score }) => [modelId, score]), [['b', 80], ['a', 70]]);
  assert.equal(board.measuredCount, 2);
});

test('with several runs on the newest day the best score shows, whatever order they arrive in', () => {
  const rows = [
    run('a', 91, '2027-03-05T09:00:00Z', { model_version: 'a_max' }), run('a', 78, '2027-03-05T18:00:00Z', { model_version: 'a_high' }),
    run('a', 91, '2027-03-05T09:00:00Z', { model_version: 'a_high' }), run('a', 99, '2027-03-04T23:00:00Z'),
  ];
  for (const order of [rows, [...rows].reverse()]) {
    assert.deepEqual(facts(order).rows.map(({ score, effort }) => [score, effort]), [[91, 'maximum effort']]);
  }
});

test('two runs that print the same London date count as the same day in summer time', () => {
  const rows = [run('a', 95, '2027-07-01T23:30:00Z'), run('a', 70, '2027-07-02T00:30:00Z')];
  for (const order of [rows, [...rows].reverse()]) {
    assert.equal(buildScoreboards(order, new Date('2027-07-05T12:00:00Z'))[0].rows[0].score, 95);
  }
});

test('the same score twice on one day picks the same run in any order', () => {
  const rows = [run('a', 95, '2027-03-01T09:00:00Z'), run('a', 95, '2027-03-01T10:00:00Z')];
  for (const order of [rows, [...rows].reverse()]) assert.equal(facts(order).rows[0].measuredAt, '2027-03-01T10:00:00Z');
});

test('scores that print the same share a rank, and a tie for the last place is never cut in half', () => {
  const date = '2027-03-01T00:00:00Z';
  const board = facts([run('a', 90.04, date), run('b', 90.01, date), run('c', 80, date), run('d', 70, date), run('e', 60, date), run('f', 60, date), run('g', 50, date)]);
  assert.deepEqual(board.rows.map(({ modelId, rank, tied }) => [modelId, rank, tied]),
    [['a', 1, true], ['b', 1, true], ['c', 3, false], ['d', 4, false], ['e', 5, true], ['f', 5, true]]);
});

test('a board names every source it shows', () => {
  const date = '2027-03-01T00:00:00Z';
  assert.equal(facts([run('a', 90, date), run('b', 80, date, { source: 'Second source' })]).source, 'Sample source and Second source');
});

test('a score links to a page a reader can open, not a data download', () => {
  const date = '2027-03-01T00:00:00Z';
  const board = facts([
    run('zip', 90, date, { source_url: 'https://epoch.ai/data/benchmark_data.zip#simpleqa_verified.csv/abc' }),
    run('log', 80, date, { source_url: 'https://logs.epoch.ai/viewer.html' }), run('other', 70, date),
  ]);
  assert.deepEqual(board.rows.map((row) => row.readableUrl),
    ['https://epoch.ai/benchmarks/simple-qa-verified', 'https://epoch.ai/benchmarks/simple-qa-verified', 'https://source.example/run']);
});

test('there are two boards, each headed by a plain question, and the missing tests are named without a score', () => {
  assert.deepEqual(SCOREBOARDS.map(({ question }) => question), ['Does it get basic facts right?', 'How does it do on the hardest problems?']);
  assert.equal(QUESTIONS_WITHOUT_A_SCORE.length, 2);
  for (const line of QUESTIONS_WITHOUT_A_SCORE) assert.doesNotMatch(line, /\d/);
});

// Copied from Epoch AI's own download (epoch.ai/data/benchmark_data.zip, simpleqa_verified.csv) on 29 December 2026.
const EPOCH_SAMPLE: [string, number, string][] = [
  ['gemini-4-neon', 75.2, '2026-11-19'], ['claude-opus-5-6', 89.1, '2026-12-21'], ['gpt-6.3-astra', 76.4, '2026-12-11'],
  ['claude-opus-5-5', 72.2, '2026-09-22'], ['claude-fable-5-2', 94, '2026-11-06'], ['gemini-4-carbon', 77.7, '2026-11-02'],
];

test('known published scores come out in the right order', () => {
  const [board] = buildScoreboards(EPOCH_SAMPLE.map(([id, score, date]) => run(id, score, date)), new Date('2026-12-29T12:00:00Z'));
  assert.deepEqual(board.rows.map(({ modelId, score }) => [modelId, score]),
    [['claude-fable-5-2', 94], ['claude-opus-5-6', 89.1], ['gemini-4-carbon', 77.7], ['gpt-6.3-astra', 76.4], ['gemini-4-neon', 75.2]]);
});

test('the stored data can fill each board, and every row shown is a stored score', () => {
  const scores = getBenchmarkScores();
  for (const definition of SCOREBOARDS) {
    // Built as of the day of its newest stored run, so this can't pass by finding nothing.
    const newest = Math.max(...scores.filter((score) => score.benchmark_id === definition.benchmarkId).map((score) => Date.parse(score.measured_at ?? '')).filter(Number.isFinite));
    assert.ok(Number.isFinite(newest), `no dated ${definition.benchmarkId} scores are stored`);
    const board = buildScoreboards(scores, new Date(newest)).find(({ id }) => id === definition.id)!;
    assert.ok(board.rows.length > 0, `${definition.benchmarkId} has scores but its board is empty`);
    assert.ok(board.rows.every((row) => row.rank <= SCOREBOARD_ROWS));
    for (const row of board.rows) {
      assert.ok(scores.some((score) => score.model_id === row.modelId && score.benchmark_id === definition.benchmarkId
        && score.score === row.score && score.measured_at === row.measuredAt && score.source_url === row.sourceUrl), `${definition.question} ${row.modelName}`);
    }
  }
});
