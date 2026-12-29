import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildScoreboards, SCOREBOARDS, SCOREBOARD_ROWS, type ScoreRow } from '../src/lib/home-scoreboards';
import { getBenchmarkScores } from '../src/db/queries';

const NOW = new Date('2027-03-10T12:00:00Z');
const run = (model: string, score: number, measured_at: string | null, extra: Partial<ScoreRow> = {}): ScoreRow => ({
  model_id: model, model_name: model, provider_name: 'Sample Lab', benchmark_id: 'simpleqa-verified', score,
  source: 'Sample source', source_url: 'https://source.example/run', measured_at, ...extra,
});
const floor = (rows: ScoreRow[]) => buildScoreboards(rows, NOW).find((board) => board.id === 'floor')!;

test('a run older than 60 days, undated or dated ahead is left out, not carried forward', () => {
  const board = floor([
    run('fresh', 60, '2027-03-01T00:00:00Z'),
    run('stale', 99, '2027-01-01T00:00:00Z'),
    run('undated', 98, null),
    run('future', 97, '2027-03-11T00:00:00Z'),
  ]);
  assert.deepEqual(board.rows.map((row) => row.modelId), ['fresh']);
});

test('a board with nothing current has no rows and no date', () => {
  const board = floor([run('stale', 99, '2027-01-01T00:00:00Z')]);
  assert.deepEqual([board.rows, board.newestShown, board.source], [[], null, null]);
});

test('scores are shown as published, equal scores share a rank, and other tests never mix in', () => {
  const board = floor([
    run('b', 90, '2027-03-02T00:00:00Z', { model_version: 'b_max' }), run('a', 90, '2027-03-01T00:00:00Z'), run('c', 80.25, '2027-03-03T00:00:00Z'),
    run('other', 100, '2027-03-03T00:00:00Z', { benchmark_id: 'frontiermath-tier-4-v2' }),
  ]);
  assert.deepEqual(board.rows.map(({ modelId, rank, tied, score }) => [modelId, rank, tied, score]),
    [['a', 1, true, 90], ['b', 1, true, 90], ['c', 3, false, 80.25]]);
  assert.equal(board.rows[1].effort, 'maximum effort');
  assert.deepEqual([board.oldestShown, board.newestShown], ['2027-03-01T00:00:00Z', '2027-03-03T00:00:00Z']);
});

test('boards with no fitting test stay empty whatever scores exist', () => {
  for (const board of buildScoreboards([run('x', 100, '2027-03-09T00:00:00Z')], NOW)) {
    if (board.benchmarkId === null) assert.equal(board.rows.length, 0, board.name);
  }
  assert.deepEqual(SCOREBOARDS.map(({ name }) => name), ['Floor Capability', 'Frontier Reality', 'Operating Envelope', 'Research Trust']);
});

test('every real row on a board matches one published score exactly', () => {
  const scores = getBenchmarkScores();
  for (const board of buildScoreboards(scores, new Date())) {
    assert.ok(board.rows.length <= SCOREBOARD_ROWS);
    for (const row of board.rows) {
      assert.ok(row.sourceUrl?.startsWith('https://'));
      assert.equal(scores.filter((score) => score.model_id === row.modelId && score.benchmark_id === board.benchmarkId
        && score.score === row.score && score.measured_at === row.measuredAt).length, 1, `${board.name}: ${row.modelName}`);
    }
  }
});
