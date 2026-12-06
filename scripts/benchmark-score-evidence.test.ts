import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { assessBenchmarkProvenance } from './benchmark-provenance';
import {
  benchmarkScoreKey,
  findVerifiedBenchmarkScoreEvidence,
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
