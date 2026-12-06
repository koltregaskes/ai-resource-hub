import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseSpeedProbes } from './scrapers/speed';
import { newestScorePerModel } from './scrapers/benchmarks';
import { createBenchmarkModelMatcher, EPOCH_TRACKS, parseDuelLabResults, parseEpochResults, parseShipSenseResults } from './scrapers/benchmark-sources';
import { benchmarkFreshness, createBenchmarkFreshness } from '../src/data/benchmark-freshness';
import { getBenchmarkScores } from '../src/db/pg-cache';
import { getDataPulse } from '../src/data/hub-dashboard';
import { getUpdatesDashboard } from '../src/data/updates-dashboard';

const now = new Date('2026-12-06T00:00:00Z');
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
