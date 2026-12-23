#!/usr/bin/env npx tsx
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type Database from 'better-sqlite3';
import { getDB, logScrapeRun } from './base';
import {
  collectDuelLabResults, collectEpochResults, collectShipSenseResults, createBenchmarkModelMatcher, DUELLAB_BENCHMARK_ID,
  DUELLAB_INDEX, EPOCH_DATA_URL, EPOCH_TRACKS, SHIP_SENSE_BENCHMARK_ID, SHIP_SENSE_URL,
} from './benchmark-sources';
import {
  createBenchmarkFreshness, lastSuccessfulCheck, type BenchmarkFreshnessFile, type BenchmarkSourceFreshness,
} from '../../src/data/benchmark-freshness';
import { blockedSourceById, isBlockedSource } from '../../src/data/source-policy';
import {
  benchmarkScoreKey, findVerifiedBenchmarkScoreEvidence, type BenchmarkScoreEvidenceCandidate,
  type VerifiedBenchmarkScoreEvidence,
} from '../benchmark-score-evidence';

const evidencePath = 'data/pg-cache/benchmark_live_evidence.json';
const freshnessPath = 'public/data/benchmarks-latest.json';

function readPreviousScores(): VerifiedBenchmarkScoreEvidence[] {
  if (!fs.existsSync(evidencePath)) return [];
  return JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
}

function readPreviousFreshness(): BenchmarkFreshnessFile | null {
  if (!fs.existsSync(freshnessPath)) return null;
  return JSON.parse(fs.readFileSync(freshnessPath, 'utf8'));
}

function writeJson(file: string, data: unknown) {
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2) + '\n');
  fs.renameSync(temporary, file);
}

export function newestScorePerModel(scores: VerifiedBenchmarkScoreEvidence[]): VerifiedBenchmarkScoreEvidence[] {
  const unique = new Map<string, VerifiedBenchmarkScoreEvidence>();
  for (const score of scores) {
    const key = benchmarkScoreKey(score.modelId, score.benchmarkId);
    const previous = unique.get(key);
    if (!previous || score.measuredAt > previous.measuredAt ||
        (score.measuredAt === previous.measuredAt && score.sourceUrl < previous.sourceUrl)) {
      unique.set(key, score);
    }
  }
  return [...unique.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, score]) => score);
}

export function storeScores(db: Database.Database, scores: VerifiedBenchmarkScoreEvidence[]): number {
  // A source may replace its own newer run: what we keep is its best score across settings, not its latest.
  const upsert = db.prepare(`
    INSERT INTO benchmark_scores (model_id, benchmark_id, score, source, source_url, measured_at, updated_at)
    VALUES (@modelId, @benchmarkId, @score, @source, @sourceUrl, @measuredAt, datetime('now'))
    ON CONFLICT(model_id, benchmark_id) DO UPDATE SET
      score = excluded.score, source = excluded.source, source_url = excluded.source_url,
      measured_at = excluded.measured_at, updated_at = datetime('now')
    WHERE (benchmark_scores.source IS excluded.source
        OR benchmark_scores.measured_at IS NULL OR benchmark_scores.measured_at <= excluded.measured_at)
      AND (benchmark_scores.score IS NOT excluded.score OR benchmark_scores.source IS NOT excluded.source
        OR benchmark_scores.source_url IS NOT excluded.source_url OR benchmark_scores.measured_at IS NOT excluded.measured_at)
  `);
  const current = db.prepare('SELECT * FROM benchmark_scores WHERE model_id = @modelId AND benchmark_id = @benchmarkId');
  const remove = db.prepare('DELETE FROM benchmark_scores WHERE model_id = @modelId AND benchmark_id = @benchmarkId');
  return db.transaction(() => scores.reduce((total, score) => {
    // A row with no verified evidence is never shown, so its date must not keep a checked result off the page.
    const row = current.get(score) as (BenchmarkScoreEvidenceCandidate & { source?: string }) | undefined;
    if (row && row.source !== score.source && !findVerifiedBenchmarkScoreEvidence(row)) remove.run(score);
    return total + upsert.run(score).changes;
  }, 0))();
}

async function main() {
  const db = getDB();
  const now = new Date();
  const sources: BenchmarkSourceFreshness[] = [];
  const catalogue = db.prepare('SELECT id, name, released FROM models').all() as { id: string; name: string; released: string | null }[];
  const matchModel = createBenchmarkModelMatcher(catalogue);
  const previous = readPreviousScores();
  const previousFreshness = readPreviousFreshness();
  const evidence: VerifiedBenchmarkScoreEvidence[] = [];
  const insertBenchmark = db.prepare(`
    INSERT OR IGNORE INTO benchmarks (id, name, category, url) VALUES (?, ?, ?, ?)
  `);
  for (const [id, , name, category] of EPOCH_TRACKS) insertBenchmark.run(id, name, category, 'https://epoch.ai/benchmarks');
  insertBenchmark.run(SHIP_SENSE_BENCHMARK_ID, 'Ship Sense', 'reasoning', 'https://dkships.github.io/ship-sense/');
  insertBenchmark.run(DUELLAB_BENCHMARK_ID, 'DuelLab GameBench 2', 'coding', 'https://benchmarks.duellab.org/methodology');

  for (const id of ['artificial-analysis', 'arena', 'open-llm-leaderboard-v2']) {
    const reason = blockedSourceById(id)?.reason ?? 'Hugging Face retired Open LLM Leaderboard v2 in March 2025.';
    sources.push({ id, status: 'error', rows: 0, newestMeasuredAt: null });
    logScrapeRun(db, `benchmarks:${id}`, 'error', 0, reason);
    console.log(`  ${id}: ${reason}`);
  }

  const collectors = [
    { id: 'epoch-ai', name: 'Epoch AI', url: EPOCH_DATA_URL, collect: collectEpochResults },
    { id: 'duellab', name: 'DuelLab', url: DUELLAB_INDEX, collect: collectDuelLabResults },
    { id: 'ship-sense', name: 'Ship Sense', url: SHIP_SENSE_URL, collect: collectShipSenseResults },
  ];
  let totalUpdated = 0;
  const collected = await Promise.all(collectors.map(async ({ id, name, url, collect }) => {
    let status: BenchmarkSourceFreshness['status'] = 'live';
    let diagnostics: { error?: string; reason?: string; unmapped?: string[]; rejected?: number };
    let scores: VerifiedBenchmarkScoreEvidence[] = [];
    try {
      if (isBlockedSource(name, url)) throw new Error('Publisher is blocked by source policy');
      const result = await collect(matchModel, now);
      scores = newestScorePerModel(result.scores.filter((row) => !isBlockedSource(row.source, row.sourceUrl)));
      diagnostics = { unmapped: result.unmapped, rejected: result.rejected };
    } catch (error) {
      diagnostics = { error: error instanceof Error ? error.message : String(error) };
    }
    if (!scores.length) {
      scores = previous.filter((row) => row.source === name &&
        matchModel(row.modelId) === row.modelId && !isBlockedSource(row.source, row.sourceUrl));
      status = scores.length ? 'cached' : 'error';
      diagnostics.reason = diagnostics.error
        ? 'Collection failed; keeping the last dated scores'
        : 'No dated permitted scores matched the catalogue';
    }
    return { id, status, scores, diagnostics };
  }));

  for (const { id, status, scores, diagnostics } of collected) {
    const updated = storeScores(db, scores);
    totalUpdated += updated;
    evidence.push(...scores);
    const newestMeasuredAt = scores.map((row) => row.measuredAt).sort().at(-1) ?? null;
    const lastLiveAt = status === 'live' ? now.toISOString() : lastSuccessfulCheck(previousFreshness, id);
    sources.push({ id, status, rows: scores.length, newestMeasuredAt, lastLiveAt });
    logScrapeRun(db, `benchmarks:${id}`, status, updated, JSON.stringify({ ...diagnostics, rows: scores.length, newestMeasuredAt }));
    console.log(`  ${id}: ${status}, ${scores.length} matched rows, ${updated} changed, newest ${newestMeasuredAt ?? 'none'}`);
  }
  const freshness = createBenchmarkFreshness(sources, now);
  const status = collected.some((source) => source.status === 'live') ? 'live'
    : evidence.length > 0 ? 'cached' : 'error';
  logScrapeRun(db, 'benchmarks', status, totalUpdated, JSON.stringify({ rows: evidence.length, newestMeasuredAt: freshness.newestMeasuredAt }));
  writeJson(evidencePath, evidence);
  writeJson(freshnessPath, freshness);
  db.close();
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
