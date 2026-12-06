#!/usr/bin/env npx tsx
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { getDB, logScrapeRun } from './base';
import { createBenchmarkModelMatcher, fetchBenchmarkData } from './benchmark-sources';
import { isBlockedSource } from '../../src/data/source-policy';
import { SPEED_PROBE_MAX_AGE_MS, SPEED_PROBE_SOURCE } from '../../src/data/speed-provenance';

const repository = 'https://github.com/Jwrede/llm-bench-data';
const exportPath = 'public/data/speed-probes.json';

type SpeedProbe = {
  modelId: string;
  modelName: string;
  speed: number;
  ttft: number;
  sourceUrl: string;
  measuredAt: string;
};

export function parseSpeedProbes(jsonl: string, sourceUrl: string, matchModel: ReturnType<typeof createBenchmarkModelMatcher>, now: Date) {
  const rows: SpeedProbe[] = [];
  const unmapped = new Set<string>();
  let rejected = 0;
  for (const [index, line] of jsonl.split('\n').entries()) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    const timestamp = Date.parse(row.timestamp);
    if (row.status !== 'healthy' || row.provider !== 'openai' || typeof row.model !== 'string' ||
        !Number.isFinite(timestamp) || timestamp > now.getTime() || timestamp < now.getTime() - SPEED_PROBE_MAX_AGE_MS ||
        !Number.isFinite(row.ttft_ms) || !Number.isFinite(row.latency_ms) || row.ttft_ms <= 0 || row.ttft_ms >= row.latency_ms ||
        !Number.isFinite(row.tokens_per_sec) || row.tokens_per_sec <= 0 ||
        !Number.isInteger(row.token_count) || row.token_count < 2) {
      rejected++;
      continue;
    }
    const modelId = matchModel(row.model);
    if (!modelId) {
      unmapped.add(row.model);
      continue;
    }
    rows.push({
      modelId, modelName: row.model, speed: row.tokens_per_sec, ttft: row.ttft_ms,
      sourceUrl: `${sourceUrl}#L${index + 1}`, measuredAt: new Date(timestamp).toISOString(),
    });
  }
  return { rows, unmapped: [...unmapped].sort(), rejected };
}

async function readDay(date: string, match: ReturnType<typeof createBenchmarkModelMatcher>, now: Date) {
  const pathname = `data/${date.slice(0, 7)}/${date}.jsonl`;
  const endpoint = `https://raw.githubusercontent.com/Jwrede/llm-bench-data/main/${pathname}`;
  const response = await fetchBenchmarkData(endpoint);
  return parseSpeedProbes(await response.text(), `${repository}/blob/main/${pathname}`, match, now);
}

async function main() {
  const db = getDB();
  try {
    const now = new Date();
    const models = db.prepare('SELECT id, name FROM models').all() as { id: string; name: string }[];
    const match = createBenchmarkModelMatcher(models);
    const modelNames = new Map(models.map(({ id, name }) => [id, name]));
    const latest = new Map<string, SpeedProbe>();
    const errors: string[] = [];
    const unmapped = new Set<string>();
    let rejected = 0;
    if (!isBlockedSource(SPEED_PROBE_SOURCE, repository)) {
      const dates = [new Date(now.getTime() - SPEED_PROBE_MAX_AGE_MS), now].map((date) => date.toISOString().slice(0, 10));
      const days = await Promise.allSettled([...new Set(dates)].map((day) => readDay(day, match, now)));
      for (const result of days) {
        if (result.status === 'rejected') {
          errors.push(String(result.reason));
          continue;
        }
        rejected += result.value.rejected;
        for (const name of result.value.unmapped) unmapped.add(name);
        for (const row of result.value.rows) {
          if ((latest.get(row.modelId)?.measuredAt ?? '') < row.measuredAt) latest.set(row.modelId, row);
        }
      }
    } else {
      errors.push('llm-bench is blocked by source policy');
    }

    const live = latest.size > 0;
    if (!live && !isBlockedSource(SPEED_PROBE_SOURCE, repository) && fs.existsSync(exportPath)) {
      const cache: { rows: SpeedProbe[] } = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
      for (const row of cache.rows) {
        if (modelNames.has(row.modelId) && Date.parse(row.measuredAt) >= now.getTime() - SPEED_PROBE_MAX_AGE_MS) latest.set(row.modelId, row);
      }
    }
    const rows = [...latest.values()].map((row) => ({ ...row, modelName: modelNames.get(row.modelId)! }))
      .sort((a, b) => a.modelName.localeCompare(b.modelName));

    const writeModel = db.prepare(`
      UPDATE models SET speed = @speed, ttft = @ttft, speed_source = @source, speed_updated = @measuredAt
      WHERE id = @modelId AND (speed_updated IS NULL OR datetime(speed_updated) < datetime(@measuredAt))
    `);
    const writeHistory = db.prepare(`
      INSERT INTO speed_history (model_id, speed, ttft, provider_endpoint, recorded_at, source)
      VALUES (@modelId, @speed, @ttft, 'OpenRouter', @measuredAt, @source)
    `);
    const updated = db.transaction(() => {
      let changes = 0;
      for (const row of rows) {
        const entry = { ...row, speed: Math.round(row.speed), ttft: Math.round(row.ttft), source: SPEED_PROBE_SOURCE };
        const result = writeModel.run(entry);
        if (result.changes) writeHistory.run(entry);
        changes += result.changes;
      }
      return changes;
    })();
    const status = live ? (updated ? 'live' : 'error') : rows.length ? 'cached' : 'error';
    const newestMeasuredAt = rows.map((row) => row.measuredAt).sort().at(-1) ?? null;
    const reason = status === 'error' ? (live ? 'No newer speed measurements' : 'No complete recent speed measurements') : null;
    logScrapeRun(db, 'speed', status, updated, JSON.stringify({
      rows: rows.length, newestMeasuredAt, reason, errors, rejected, unmapped: [...unmapped].sort(),
    }));
    console.log(`  Speed: ${status}, ${rows.length} matched, ${updated} updated, newest ${newestMeasuredAt ?? 'none'}`);
    const temporary = `${exportPath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({
      generatedAt: now.toISOString(), newestMeasuredAt, status, source: SPEED_PROBE_SOURCE, rows,
    }, null, 2) + '\n');
    fs.renameSync(temporary, exportPath);
  } catch (error) {
    logScrapeRun(db, 'speed', 'error', 0, String(error));
    throw error;
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error); process.exitCode = 1; });
}
