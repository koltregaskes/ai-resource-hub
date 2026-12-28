import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assessBenchmarkProvenance } from './benchmark-provenance';
import {
  benchmarkScoreKey,
  findVerifiedBenchmarkScoreEvidence,
  isVerifiedBenchmarkScoreEvidence,
  readCollectedBenchmarkEvidence,
  UNRESOLVED_BENCHMARK_SCORE_REVIEWS,
  VERIFIED_BENCHMARK_SCORE_EVIDENCE,
  VERIFIED_LABEL_ONLY_REMEDIATION_KEYS,
} from './benchmark-score-evidence';

interface CachedScore {
  model_id: string;
  benchmark_id: string;
  score: number;
  source: string | null;
  source_url: string | null;
  measured_at: string | null;
}

const cachePath = path.join(process.cwd(), 'data', 'pg-cache', 'benchmark_scores.json');
const cachedScores = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as CachedScore[];
const cacheByKey = new Map(
  cachedScores.map((row) => [benchmarkScoreKey(row.model_id, row.benchmark_id), row]),
);

test('verified evidence entries are unique, public, dated, and reflected in the cache', () => {
  const keys = VERIFIED_BENCHMARK_SCORE_EVIDENCE.map((entry) => (
    benchmarkScoreKey(entry.modelId, entry.benchmarkId)
  ));
  assert.equal(new Set(keys).size, keys.length);

  for (const evidence of VERIFIED_BENCHMARK_SCORE_EVIDENCE) {
    const key = benchmarkScoreKey(evidence.modelId, evidence.benchmarkId);
    const cached = cacheByKey.get(key);
    assert.ok(cached, `missing cache row ${key}`);
    const selected = findVerifiedBenchmarkScoreEvidence(cached);
    assert.ok(selected, `${key} must have an exact evidence binding`);
    assert.ok(Date.parse(selected.measuredAt) >= Date.parse(evidence.measuredAt), `${key} must preserve or supersede the reviewed measurement`);
    assert.match(evidence.sourceUrl, /^https:\/\//);
    assert.ok(Number.isFinite(Date.parse(evidence.measuredAt)));
    assert.ok(evidence.evidenceNote.length > 20);
  }
});

test('unresolved evidence scope covers label-only rows and generic Arena discovery URLs', () => {
  const unresolvedKeys = UNRESOLVED_BENCHMARK_SCORE_REVIEWS.map((entry) => (
    benchmarkScoreKey(entry.modelId, entry.benchmarkId)
  ));
  const unresolvedKeySet = new Set(unresolvedKeys);

  assert.equal(VERIFIED_BENCHMARK_SCORE_EVIDENCE.length, 41);
  assert.equal(UNRESOLVED_BENCHMARK_SCORE_REVIEWS.length, 92);
  assert.equal(unresolvedKeySet.size, unresolvedKeys.length);
  assert.equal(VERIFIED_LABEL_ONLY_REMEDIATION_KEYS.size, 23);

  const arenaRows = cachedScores.filter((row) => row.benchmark_id === 'chatbot-arena-elo');
  // 46 = the Arena rows in scripts/seed-db.ts. Since #35 the historical fallback in
  // scripts/scrapers/benchmarks.ts no longer upserts, so the five fallback-only rows
  // (deepseek-v3, gemini-2.0-flash, gpt-4.1, mistral-small-3.1, qwen-2.5-72b) left the cache.
  assert.equal(arenaRows.length, 46);
  for (const row of arenaRows) {
    const key = benchmarkScoreKey(row.model_id, row.benchmark_id);
    assert.ok(unresolvedKeySet.has(key), `${key} must have an explicit unresolved review`);
  }

  for (const review of UNRESOLVED_BENCHMARK_SCORE_REVIEWS) {
    const key = benchmarkScoreKey(review.modelId, review.benchmarkId);
    const cached = cacheByKey.get(key);
    assert.ok(cached, `missing unresolved cache row ${key}`);
    const selected = findVerifiedBenchmarkScoreEvidence(cached);
    if (selected) {
      assert.equal(cached.benchmark_id === 'chatbot-arena-elo', false);
      assert.ok(review.reason.length > 20);
      continue;
    }
    assert.ok(
      cached.source_url === null || cached.source_url === 'https://chat.lmsys.org',
      `${key} must remain without invented row-level evidence`,
    );
    assert.ok(review.reason.length > 20);
    if (review.contextUrl) assert.match(review.contextUrl, /^https:\/\//);

    const benchmarkUrl = cached.benchmark_id === 'chatbot-arena-elo'
      ? 'https://chat.lmsys.org'
      : null;
    const assessment = assessBenchmarkProvenance(
      cached,
      { id: cached.benchmark_id, url: benchmarkUrl },
    );
    assert.equal(assessment.rankable, false, `${key} must remain non-rankable`);
  }
});

test('isVerifiedBenchmarkScoreEvidence validates required and optional fields consumed downstream', () => {
  const validBase = {
    modelId: 'example-model',
    benchmarkId: 'gpqa-diamond',
    score: 72.5,
    source: 'Epoch AI',
    sourceUrl: 'https://logs.epoch.ai/inspect-viewer/example/viewer.html',
    measuredAt: '2026-08-06T22:17:56.000Z',
    evidenceNote: 'Epoch AI (CC BY 4.0) example run.',
  };

  assert.equal(isVerifiedBenchmarkScoreEvidence(validBase), true);
  assert.equal(isVerifiedBenchmarkScoreEvidence({ ...validBase, measuredAt: '2026-08-06' }), true);
  assert.equal(isVerifiedBenchmarkScoreEvidence({ ...validBase, modelVersion: 'example-model-2026', stderr: 0 }), true);
  assert.equal(isVerifiedBenchmarkScoreEvidence({ ...validBase, stderr: 1.25 }), true);

  for (const evidence of VERIFIED_BENCHMARK_SCORE_EVIDENCE) {
    assert.equal(isVerifiedBenchmarkScoreEvidence(evidence), true, `verified entry ${evidence.modelId}:${evidence.benchmarkId}`);
  }

  const liveResult = readCollectedBenchmarkEvidence();
  const rawLive = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data', 'pg-cache', 'benchmark_live_evidence.json'), 'utf8')) as unknown[];
  assert.equal(liveResult.status, 'available');
  assert.equal(liveResult.error, null);
  assert.equal(liveResult.skippedCount, 0);
  assert.equal(liveResult.rows.length, rawLive.length);

  const invalidCases: Array<[string, unknown]> = [
    ['null row', null],
    ['primitive row', 'bad'],
    ['array row', []],
    ['missing modelId', { ...validBase, modelId: undefined }],
    ['blank modelId', { ...validBase, modelId: '   ' }],
    ['numeric benchmarkId', { ...validBase, benchmarkId: 42 }],
    ['string score', { ...validBase, score: '72.5' }],
    ['NaN score', { ...validBase, score: Number.NaN }],
    ['Infinity score', { ...validBase, score: Number.POSITIVE_INFINITY }],
    ['missing source', { ...validBase, source: undefined }],
    ['blank source', { ...validBase, source: '' }],
    ['non-string source', { ...validBase, source: ['Epoch AI'] }],
    ['missing sourceUrl', { ...validBase, sourceUrl: undefined }],
    ['non-URL sourceUrl', { ...validBase, sourceUrl: 'not-a-url' }],
    ['javascript sourceUrl', { ...validBase, sourceUrl: 'javascript:alert(1)' }],
    ['ftp sourceUrl', { ...validBase, sourceUrl: 'ftp://example.com/file' }],
    ['credentialed sourceUrl', { ...validBase, sourceUrl: 'https://user:pass@example.com/run' }],
    ['missing measuredAt', { ...validBase, measuredAt: undefined }],
    ['non-date measuredAt', { ...validBase, measuredAt: 'not-a-date' }],
    ['non-ISO measuredAt', { ...validBase, measuredAt: 'August 6, 2026' }],
    ['impossible calendar date', { ...validBase, measuredAt: '2025-02-30' }],
    ['impossible month', { ...validBase, measuredAt: '2026-13-01T00:00:00Z' }],
    ['invalid ISO time', { ...validBase, measuredAt: '2026-08-06T99:99:99Z' }],
    ['missing evidenceNote', (() => { const { evidenceNote: _, ...rest } = validBase; return rest; })()],
    ['null evidenceNote', { ...validBase, evidenceNote: null }],
    ['blank evidenceNote', { ...validBase, evidenceNote: '  ' }],
    ['numeric evidenceNote', { ...validBase, evidenceNote: 123 }],
    ['object evidenceNote', { ...validBase, evidenceNote: { text: 'CC BY 4.0' } }],
    ['null modelVersion', { ...validBase, modelVersion: null }],
    ['blank modelVersion', { ...validBase, modelVersion: '' }],
    ['numeric modelVersion', { ...validBase, modelVersion: 2 }],
    ['null stderr', { ...validBase, stderr: null }],
    ['string stderr', { ...validBase, stderr: '1.2' }],
    ['negative stderr', { ...validBase, stderr: -0.1 }],
    ['NaN stderr', { ...validBase, stderr: Number.NaN }],
    ['Infinity stderr', { ...validBase, stderr: Number.POSITIVE_INFINITY }],
  ];
  for (const [label, candidate] of invalidCases) {
    assert.equal(isVerifiedBenchmarkScoreEvidence(candidate), false, `expected invalid: ${label}`);
  }
});

test('readCollectedBenchmarkEvidence distinguishes available, partial, and unavailable states', () => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'airh-evidence-status-'));
  const validRow = {
    modelId: 'example-model',
    benchmarkId: 'gpqa-diamond',
    score: 72.5,
    source: 'Epoch AI',
    sourceUrl: 'https://logs.epoch.ai/inspect-viewer/example/viewer.html',
    measuredAt: '2026-08-06T22:17:56.000Z',
    evidenceNote: 'Epoch AI (CC BY 4.0) example run.',
  };
  try {
    const missing = readCollectedBenchmarkEvidence(path.join(dir, 'missing.json'));
    assert.equal(missing.status, 'unavailable');
    assert.equal(missing.rows.length, 0);
    assert.equal(missing.skippedCount, 0);
    assert.ok(missing.error);

    const brokenPath = path.join(dir, 'broken.json');
    fs.writeFileSync(brokenPath, '{not json', 'utf8');
    const broken = readCollectedBenchmarkEvidence(brokenPath);
    assert.equal(broken.status, 'unavailable');
    assert.equal(broken.rows.length, 0);
    assert.equal(broken.skippedCount, 0);
    assert.ok(broken.error);

    const objPath = path.join(dir, 'object.json');
    fs.writeFileSync(objPath, '{"rows":[]}', 'utf8');
    const obj = readCollectedBenchmarkEvidence(objPath);
    assert.equal(obj.status, 'unavailable');
    assert.equal(obj.rows.length, 0);
    assert.equal(obj.skippedCount, 0);
    assert.ok(obj.error);

    const emptyPath = path.join(dir, 'empty.json');
    fs.writeFileSync(emptyPath, '[]', 'utf8');
    const empty = readCollectedBenchmarkEvidence(emptyPath);
    assert.equal(empty.status, 'available');
    assert.equal(empty.rows.length, 0);
    assert.equal(empty.skippedCount, 0);
    assert.equal(empty.error, null);

    const mixedPath = path.join(dir, 'mixed.json');
    fs.writeFileSync(mixedPath, JSON.stringify([validRow, { ...validRow, evidenceNote: null }, { bad: true }]), 'utf8');
    const mixed = readCollectedBenchmarkEvidence(mixedPath);
    assert.equal(mixed.status, 'partial');
    assert.equal(mixed.rows.length, 1);
    assert.equal(mixed.skippedCount, 2);
    assert.match(mixed.error ?? '', /skipped 2 invalid row\(s\)/);

    const allBadPath = path.join(dir, 'all-bad.json');
    const { evidenceNote: _, ...withoutNote } = validRow;
    fs.writeFileSync(allBadPath, JSON.stringify([withoutNote, { ...validRow, stderr: -1 }]), 'utf8');
    const allBad = readCollectedBenchmarkEvidence(allBadPath);
    assert.equal(allBad.status, 'unavailable');
    assert.equal(allBad.rows.length, 0);
    assert.equal(allBad.skippedCount, 2);
    assert.match(allBad.error ?? '', /skipped 2 invalid row\(s\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
