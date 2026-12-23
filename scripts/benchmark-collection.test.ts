import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseSpeedProbes } from './scrapers/speed';
import Database from 'better-sqlite3';
import { newestScorePerModel, storeScores } from './scrapers/benchmarks';
import { stoppedBenchmarkSources } from './check-benchmark-sources';
import { bestRunPerModel, collectEpochResults, createBenchmarkModelMatcher, EPOCH_TRACKS, parseDuelLabResults, parseEpochResults, parseShipSenseResults } from './scrapers/benchmark-sources';
import { benchmarkFreshness, createBenchmarkFreshness, effortLabel } from '../src/data/benchmark-freshness';
import { getBenchmarkScores } from '../src/db/pg-cache';
import { getDataPulse } from '../src/data/hub-dashboard';
import { getUpdatesDashboard } from '../src/data/updates-dashboard';

const now = new Date('2026-12-06T00:00:00Z');
const ANTHROPIC_CARD = 'https://www-cdn.anthropic.com/0dd865075ad3132672ee0ab40b05a53f14cf5288.pdf';
const frontier = [
  ['gpt-6.2-sol', 'GPT-6.2 Sol', 'OpenAI/GPT-6.2 Sol'],
  ['gpt-6.2-sol-pro', 'GPT-6.2 Sol Pro', 'gpt-6.2-sol-pro_max'],
  ['gpt-6.2-astra', 'GPT-6.2 Astra', 'GPT-6.2 Astra'],
  ['gpt-6.2-astra-pro', 'GPT-6.2 Astra Pro', 'gpt-6.2-astra-pro'],
  ['gemini-4-neon', 'Gemini 4 Neon', 'gemini-4-neon_xhigh'],
  ['gemini-4-hydrogen', 'Gemini 4 Hydrogen', 'google/Gemini 4 Hydrogen'],
  ['qwen4-max', 'Qwen4 Max', 'qwen4-max_xhigh'],
  ['qwen4-35b-a3b', 'Qwen4 35B A3B', 'Qwen/Qwen4-35B-A3B'],
  ['glm-5.4', 'GLM 5.4', 'glm-5.4_max'],
  ['minimax-m4', 'MiniMax M4', 'MiniMax-M-4'],
  ['claude-fable-5.2', 'Claude Fable 5.2', 'claude-fable-5-2_max'],
];
const match = createBenchmarkModelMatcher(frontier.map(([id, name]) => ({ id, name })));
const fixture = readFileSync(new URL('./fixtures/benchmarks/epoch-gpqa.csv', import.meta.url), 'utf8');

test('catalogue matcher distinguishes frontier variants and rejects unreviewed aliases', () => {
  for (const [id, , query] of frontier) assert.equal(match(query), id, query);
  assert.equal(match('gpt-6.2-sol-pro-experimental'), null);
  assert.equal(match('claude-fable-5-2-fallback_max'), null);
  const ambiguous = createBenchmarkModelMatcher([{ id: 'a', name: 'Same name' }, { id: 'b', name: 'Same-name' }]);
  assert.equal(ambiguous('same-name'), null);
});

test('a dated snapshot matches only when it is dated around the catalogue release', () => {
  const dated = createBenchmarkModelMatcher([
    { id: 'claude-opus-4.5', name: 'Claude Opus 4.5', released: '2025-11-24' },
    { id: 'claude-3.5-sonnet', name: 'Claude 3.5 Sonnet', released: '2024-10-22' },
    { id: 'gpt-5', name: 'GPT-5', released: '2025-08-07' },
    { id: 'undated', name: 'Undated', released: null },
    { id: 'qwen3-max', name: 'Qwen3-Max', released: '2025-09-01' },
  ]);
  assert.equal(dated('claude-opus-4-5-20251101_32K'), 'claude-opus-4.5');
  assert.equal(dated('gpt-5-2025-08-07_high'), 'gpt-5');
  assert.equal(dated('claude-3-5-sonnet-20241022'), 'claude-3.5-sonnet');
  assert.equal(dated('claude-3-5-sonnet-20240620'), null);
  assert.equal(dated('undated-2025-01-01'), null);
  assert.equal(dated('gpt-5-preview'), null);
  assert.equal(dated('qwen3-max-2025-09-23'), null);
  assert.equal(effortLabel('claude-opus-4-5-20251101_32K'), 'thinking budget: 32K');
  assert.equal(effortLabel('gpt-5-2025-08-07_high'), 'effort: high');
  assert.equal(effortLabel('gpt-5_default'), 'effort: default');
});

test('Epoch AI fixture retains evaluator dates, zero scores and unmapped names', () => {
  const result = parseEpochResults(fixture, EPOCH_TRACKS[0], match, now);
  assert.equal(result.scores.length, 2);
  const [glm, sol] = result.scores;
  assert.equal(glm.measuredAt, '2026-12-03T16:41:52.000Z');
  assert.equal(glm.score, 90.53030303);
  assert.equal(glm.source, 'Epoch AI');
  assert.match(glm.sourceUrl, /^https:\/\/logs\.epoch\.ai\//);
  assert.equal(sol.modelId, 'gpt-6.2-sol');
  assert.deepEqual(result.unmapped, ['Ergo']);
  const header = fixture.split('\n')[0];
  const zero = `${header}\nGPT-6.2 Sol,0,0,2026-11-17,"OpenAI, Inc.",,,,,,,2026-12-01T00:00:00Z,test-run`;
  assert.equal(parseEpochResults(zero, EPOCH_TRACKS[0], match, now).scores[0].score, 0);
  assert.throws(() => parseEpochResults('model,score', EPOCH_TRACKS[0], match, now), /Unexpected Epoch AI CSV/);
  assert.equal(parseEpochResults(fixture, EPOCH_TRACKS[0], match, new Date('2025-01-01')).scores.length, 0);
});

test('DuelLab uses ranked rows, keeps the exact scores and uses the last measured match', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/benchmarks/duellab-overall.json', import.meta.url), 'utf8'));
  const release = fixture.public_release_id;
  const url = `https://benchmarks.duellab.org/releases/${release}/leaderboard/overall.json`;
  const [row, pro] = parseDuelLabResults(fixture, release, url, match, now).scores;
  assert.equal(row.modelId, 'claude-fable-5.2');
  assert.equal(row.measuredAt, '2026-12-03T23:40:02.000Z');
  assert.equal(row.score, fixture.rows[0].score);
  assert.ok(row.sourceUrl.startsWith(url + '#'));
  assert.equal(pro.modelId, 'gpt-6.2-sol-pro');
  assert.throws(() => parseDuelLabResults(fixture, 'different-release', url, match, now), /do not match/);
  fixture.rows[0].last_measured_at = null;
  fixture.rows[1].ranking_status = 'provisional';
  assert.equal(parseDuelLabResults(fixture, release, url, match, now).rejected, 2);
});

test('Ship Sense scores use only ranked rows from the current dated version', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/benchmarks/ship-sense.json', import.meta.url), 'utf8'));
  const result = parseShipSenseResults(fixture, match, now);
  const row = result.scores.find((score) => score.modelId === 'minimax-m4');
  assert.ok(row);
  assert.equal(row.measuredAt, '2026-12-03T00:00:00.000Z');
  assert.equal(row.score, 87.6674177077403);
  assert.match(row.sourceUrl, /2026-12-03-v4.11/);
  fixture.runs[0].models[0].bench_version = 'v4.10';
  assert.equal(parseShipSenseResults(fixture, match, now).rejected, 1);
});

test('speed fixture accepts complete recent measured probes and rejects zero TTFT', () => {
  const csv = readFileSync(new URL('./fixtures/benchmarks/llm-bench-speed.jsonl', import.meta.url), 'utf8');
  const result = parseSpeedProbes(csv, 'https://github.com/Jwrede/llm-bench-data/blob/main/sample.jsonl', match, now);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].modelId, 'gpt-6.2-sol');
  assert.equal(result.rows[0].ttft, 974);
  assert.equal(result.rows[0].measuredAt, '2026-12-05T23:00:01.000Z');
  assert.ok(result.rows[0].sourceUrl.endsWith('#L1'));
  assert.equal(result.rejected, 1);
  assert.equal(parseSpeedProbes(csv, 'https://example.com/', match, new Date('2026-12-07')).rows.length, 0);
});

test('latest measured run wins independently of input order', () => {
  const [row] = parseEpochResults(fixture, EPOCH_TRACKS[0], match, now).scores;
  const older = { ...row, measuredAt: '2026-11-20T00:00:00.000Z' };
  assert.deepEqual(newestScorePerModel([row, older]), [row]);
  assert.deepEqual(newestScorePerModel([older, row]), [row]);
});

test('freshness file carries attempt time, measurement time, source states and row counts', () => {
  const sources = [
    { id: 'live', status: 'live', rows: 2, newestMeasuredAt: '2026-12-03T16:41:52.000Z' },
    { id: 'cached', status: 'cached', rows: 3, newestMeasuredAt: '2026-11-07T00:00:00.000Z' },
    { id: 'error', status: 'error', rows: 0, newestMeasuredAt: null },
  ] as const;
  assert.deepEqual(createBenchmarkFreshness([...sources], now), {
    generatedAt: now.toISOString(), newestMeasuredAt: '2026-12-03T16:41:52.000Z', sources,
  });
  assert.equal(createBenchmarkFreshness([], now).newestMeasuredAt, null);
});

test('benchmark freshness distinguishes attempts from measurements and ignores recomputation', () => {
  const freshness = benchmarkFreshness([{ measured_at: '2020-01-01', updated_at: '2030-01-01' }], [
    { scraper: 'benchmarks:chatbot-arena', finished_at: '2026-10-03T00:00:00Z' },
    { scraper: 'quality-scores', finished_at: '2030-01-01' },
  ]);
  assert.equal(freshness.measuredAt, '2020-01-01T00:00:00.000Z');
  assert.equal(freshness.attemptedAt, '2026-10-03T00:00:00.000Z');
  assert.equal(freshness.sourceVerifiedAt, null);
  assert.equal(benchmarkFreshness([], []).measuredAt, null);
  const pulse = getDataPulse().find((entry) => entry.id === 'meta')!;
  assert.equal(pulse.updatedAt, benchmarkFreshness(getBenchmarkScores(), []).measuredAt);
  assert.equal(pulse.sourceVerifiedAt, null);
  assert.match(pulse.note, /Latest measurement/);
  const card = getUpdatesDashboard().find((entry) => entry.id === 'benchmarks')!;
  assert.equal(card.status, 'watch');
  assert.equal(card.lastRefreshed, pulse.updatedAt);
  assert.ok(card.highlights.every((entry) => entry.date === pulse.updatedAt));
});

const epochHeader = 'Model version,Best score (across scorers),Started at,id,Log viewer,stderr';
const epochCsv = (...rows: string[]) => [epochHeader, ...rows].join('\n');

test('a later low-effort run does not replace a higher score at another effort', () => {
  const { scores } = parseEpochResults(epochCsv(
    'gpt-6.2-sol_max,0.90,2026-11-01T00:00:00Z,a,,0.01',
    'gpt-6.2-sol_none,0.60,2026-12-01T00:00:00Z,b,,0.02',
  ), EPOCH_TRACKS[0], match, now);
  assert.equal(scores.length, 1);
  assert.equal(scores[0].score, 90);
  assert.equal(scores[0].stderr, 1);
  assert.equal(scores[0].modelVersion, 'gpt-6.2-sol_max');
  assert.equal(scores[0].measuredAt, '2026-11-01T00:00:00.000Z');
  assert.equal(effortLabel(scores[0].modelVersion), 'effort: max');
  assert.equal(effortLabel('gpt-6.2-sol'), null);
});

test('a later run of the same setting replaces the earlier one, even when lower', () => {
  const [row] = parseEpochResults(fixture, EPOCH_TRACKS[0], match, now).scores;
  const rerun = { ...row, score: 50, measuredAt: '2026-12-05T00:00:00.000Z' };
  assert.deepEqual(bestRunPerModel([row, rerun]), [rerun]);
  assert.deepEqual(bestRunPerModel([rerun, row]), [rerun]);
  // A higher score that is too old to be shown must not hide a current one.
  const old = { ...row, modelVersion: 'gpt-6.2-sol_xhigh', score: 99, measuredAt: '2025-11-01T00:00:00.000Z' };
  const current = { ...row, modelVersion: 'gpt-6.2-sol_low', score: 10, measuredAt: '2026-12-01T00:00:00.000Z' };
  assert.deepEqual(bestRunPerModel([old, current], now), [current]);
  assert.deepEqual(bestRunPerModel([current, old], now), [current]);
  assert.deepEqual(bestRunPerModel([old], now), [old]);
});

test('a changed Epoch file is refused instead of read as fewer scores', () => {
  assert.throws(() => parseEpochResults(
    'Model version,Best score (across scorers),Started at,id,Log viewer\n', EPOCH_TRACKS[0], match, now,
  ), /Unexpected Epoch AI CSV columns/);
  // Scores switching from a fraction to a percentage leaves every row unreadable.
  assert.throws(() => parseEpochResults(
    epochCsv('gpt-6.2-sol_max,90,2026-11-01T00:00:00Z,a,,'), EPOCH_TRACKS[0], match, now,
  ), /rows unreadable/);
});

test('a dead Epoch source throws rather than returning an empty result', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('gone', { status: 503 }));
  await assert.rejects(collectEpochResults(match, now), /HTTP 503/);
});

test('an older Epoch row replaces a newer Epoch row but not another source', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE benchmark_scores (model_id TEXT, benchmark_id TEXT, score REAL, source TEXT,
    source_url TEXT, measured_at TEXT, updated_at TEXT, UNIQUE(model_id, benchmark_id))`);
  const [row] = parseEpochResults(fixture, EPOCH_TRACKS[0], match, now).scores;
  storeScores(db, [{ ...row, score: 60, measuredAt: '2026-12-05T00:00:00.000Z' }]);
  storeScores(db, [row]);
  assert.equal((db.prepare('SELECT score FROM benchmark_scores').get() as { score: number }).score, row.score);
  // A newer figure with no verified evidence is never shown, so it must not block the checked result.
  db.prepare("UPDATE benchmark_scores SET source = 'Another', score = 70, measured_at = '2026-12-05'").run();
  storeScores(db, [row]);
  assert.equal((db.prepare('SELECT score FROM benchmark_scores').get() as { score: number }).score, row.score);
  // A newer figure from another source that is shown keeps its place.
  db.prepare(`UPDATE benchmark_scores SET model_id = 'claude-opus-4.5', benchmark_id = 'gpqa-diamond',
    source = 'Anthropic evaluation', score = 87, source_url = ?, measured_at = '2026-02-05'`).run(ANTHROPIC_CARD);
  storeScores(db, [{ ...row, modelId: 'claude-opus-4.5', benchmarkId: 'gpqa-diamond', measuredAt: '2025-11-24T00:00:00.000Z' }]);
  assert.equal((db.prepare('SELECT score FROM benchmark_scores').get() as { score: number }).score, 87);
  db.close();
});

test('the alarm names a source only after a day without a successful read', () => {
  const file = (lastLiveAt: string | null) => createBenchmarkFreshness(
    ['epoch-ai', 'duellab', 'ship-sense'].map((id) => ({
      id, status: 'cached' as const, rows: 1, newestMeasuredAt: null, lastLiveAt,
    })), now);
  assert.deepEqual(stoppedBenchmarkSources(file('2026-12-05T01:00:00.000Z'), now), []);
  assert.equal(stoppedBenchmarkSources(file('2026-12-04T23:00:00.000Z'), now).length, 3);
  assert.equal(stoppedBenchmarkSources(file(null), now).length, 3);
  assert.equal(stoppedBenchmarkSources(null, now).length, 3);
});
