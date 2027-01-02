#!/usr/bin/env npx tsx
import { applyModelFieldEvidence } from './lib/public-model-fields';
import { modelUnits } from '../src/lib/model-units';
/**
 * Generates a downloadable CSV/TSV spreadsheet of all model data.
 * Like Alan D. Thompson's model table — filterable, sortable, comprehensive.
 *
 * Run: npx tsx scripts/generate-spreadsheet.ts
 * Output: public/data/ai-models-comparison.csv
 *         public/data/ai-models-comparison.json (for web table)
 *
 * Included in the daily build pipeline.
 */
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { getAiResourceHubSqlitePath } from './sqlite-path';
import { isPubliclyVerifiedModel, type ModelVerification } from '../src/data/model-verification';
import { isCurrentSpeedProbe, SPEED_PROBE_SOURCE } from '../src/data/speed-provenance';
import { isBlockedSource } from '../src/data/source-policy';
import { assessBenchmarkProvenance } from '../src/data/benchmark-provenance';
import {
  findVerifiedBenchmarkScoreEvidence,
  type VerifiedBenchmarkScoreEvidence,
} from './benchmark-score-evidence';

interface ModelRow {
  id: string;
  name?: string | null;
  provider_id?: string | null;
  provider_name?: string | null;
  input_price?: number | string | null;
  output_price?: number | string | null;
  context_window?: number | string | null;
  max_output?: number | string | null;
  speed?: number | string | null;
  speed_source?: string | null;
  quality_score?: number | string | null;
  released?: string | null;
  open_source?: boolean | number | null;
  modality?: string | null;
  api_available?: boolean | number | null;
  category?: string | null;
  status?: string | null;
  pricing_source?: string | null;
  pricing_updated?: string | null;
  notes?: string | null;
  model_verification?: ModelVerification;
}

interface BenchmarkScoreRow {
  model_id: string;
  benchmark_id: string;
  score: number;
  source?: string | null;
  source_url?: string | null;
  measured_at?: string | null;
}

interface SpeedRow {
  id?: number | string;
  model_id: string;
  ttft?: number | string | null;
  speed?: number | string | null;
  tps?: number | string | null;
  provider_endpoint?: string | null;
  recorded_at?: string | null;
  source?: string | null;
}

interface ProviderRow {
  id: string;
  name?: string | null;
}

interface SpreadsheetSource {
  label: string;
  models: ModelRow[];
  benchmarkScores: BenchmarkScoreRow[];
  speedData: SpeedRow[];
  close: () => void;
}

function publicStatus(status: unknown): string {
  return String(status ?? 'active').toLowerCase();
}

function isPublicModel(model: ModelRow): boolean {
  return isPubliclyVerifiedModel(model);
}

function readCacheArray<T>(name: string): T[] {
  const filePath = path.join(process.cwd(), 'data', 'pg-cache', `${name}.json`);
  if (!fs.existsSync(filePath)) return [];
  return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T[];
}

function readSqliteSource(): SpreadsheetSource | null {
  const dbPath = getAiResourceHubSqlitePath();
  if (!fs.existsSync(dbPath)) return null;

  const db = new Database(dbPath, { readonly: true });

  try {
    const models = db.prepare(`
      SELECT
        m.id, m.name, m.provider_id,
        p.name as provider_name,
        m.input_price, m.output_price,
        m.context_window, m.max_output,
        m.speed, m.speed_source, m.quality_score,
        m.released, m.open_source,
        m.modality, m.api_available,
        m.category, m.status,
        m.pricing_source, m.pricing_updated,
        m.notes
      FROM models m
      LEFT JOIN providers p ON p.id = m.provider_id
      WHERE LOWER(COALESCE(m.status, 'active')) IN ('active', 'tracking', 'preview')
      ORDER BY
        CASE m.status
          WHEN 'active' THEN 0
          WHEN 'tracking' THEN 1
          WHEN 'preview' THEN 2
          WHEN 'deprecated' THEN 3
          WHEN 'retired' THEN 4
          ELSE 5
        END,
        m.name ASC
    `).all() as ModelRow[];

    const benchmarkScores = db.prepare(`
      SELECT model_id, benchmark_id, score, source, source_url, measured_at
      FROM benchmark_scores
    `).all() as BenchmarkScoreRow[];

    const speedData = db.prepare(`
      SELECT model_id, ttft, speed as tps, provider_endpoint, recorded_at, source
      FROM speed_history
      WHERE id IN (
        SELECT MAX(id) FROM speed_history GROUP BY model_id
      )
    `).all() as SpeedRow[];

    const verifiedModels = new Map(readCacheArray<ModelRow>('models')
      .filter(model => model.model_verification)
      .map(model => [model.id, model]));
    return {
      label: `SQLite (${dbPath})`,
      models: models.map(model => {
        const verified = verifiedModels.get(model.id);
        return verified && verified.provider_id === model.provider_id
          ? { ...model, notes: verified.notes, model_verification: verified.model_verification }
          : model;
      }).filter(isPublicModel),
      benchmarkScores,
      speedData,
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

function readPgCacheSource(): SpreadsheetSource | null {
  const cacheModels = readCacheArray<ModelRow>('models');
  const publicModels = cacheModels.filter(isPublicModel);
  if (publicModels.length === 0) return null;

  const providersById = new Map(
    readCacheArray<ProviderRow>('providers').map((provider) => [provider.id, provider])
  );

  const models = publicModels
    .map((model) => ({
      ...model,
      provider_name: model.provider_name
        || providersById.get(String(model.provider_id ?? ''))?.name
        || model.provider_id
        || '',
    }))
    .sort((a, b) => {
      const statusRank = (status: unknown) => {
        switch (publicStatus(status)) {
          case 'active': return 0;
          case 'tracking': return 1;
          case 'preview': return 2;
          case 'deprecated': return 3;
          case 'retired': return 4;
          default: return 5;
        }
      };

      const rankDiff = statusRank(a.status) - statusRank(b.status);
      if (rankDiff !== 0) return rankDiff;

      return String(a.name ?? '').localeCompare(String(b.name ?? ''));
    });

  const latestSpeedByModel = new Map<string, SpeedRow>();
  for (const row of readCacheArray<SpeedRow>('speed_history')) {
    if (!row.model_id) continue;

    const current = latestSpeedByModel.get(row.model_id);
    const rowId = Number(row.id ?? 0);
    const currentId = Number(current?.id ?? 0);
    const rowTime = Date.parse(row.recorded_at ?? '');
    const currentTime = Date.parse(current?.recorded_at ?? '');

    if (
      !current
      || rowId > currentId
      || (rowId === currentId && Number.isFinite(rowTime) && (!Number.isFinite(currentTime) || rowTime > currentTime))
    ) {
      latestSpeedByModel.set(row.model_id, {
        model_id: row.model_id,
        ttft: row.ttft,
        tps: row.tps ?? row.speed,
        provider_endpoint: row.provider_endpoint,
        recorded_at: row.recorded_at,
        source: row.source,
      });
    }
  }

  return {
    label: 'Postgres JSON cache (data/pg-cache)',
    models,
    benchmarkScores: readCacheArray<BenchmarkScoreRow>('benchmark_scores'),
    speedData: Array.from(latestSpeedByModel.values()),
    close: () => {},
  };
}

function selectSpreadsheetSource(): SpreadsheetSource {
  const sqliteSource = readSqliteSource();
  const cacheSource = readPgCacheSource();

  if (cacheSource && (!sqliteSource || cacheSource.models.length > sqliteSource.models.length)) {
    sqliteSource?.close();
    return cacheSource;
  }

  if (sqliteSource) {
    cacheSource?.close();
    return sqliteSource;
  }

  if (cacheSource) return cacheSource;

  throw new Error('No model source available. Expected SQLite data or data/pg-cache/models.json.');
}

function toBoolean(value: unknown): boolean | null {
  if (value === true || value === 1 || value === '1') return true;
  if (value === false || value === 0 || value === '0') return false;
  return null;
}

function toNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

/**
 * Hub #1569: drop numbers from sources whose current terms bar our use, before
 * anything is written to the public CSV/JSON.
 */
function licensedRowsOnly(source: Pick<SpreadsheetSource, 'models' | 'benchmarkScores' | 'speedData'>) {
  return {
    models: source.models.map((model) => (
      isBlockedSource(model.speed_source) ? { ...model, speed: null, speed_source: null } : model
    )),
    benchmarkScores: source.benchmarkScores.filter((row) => !isBlockedSource(row.source, row.source_url)),
    speedData: source.speedData.filter((row) => !isBlockedSource(row.source) &&
      (row.source !== SPEED_PROBE_SOURCE || isCurrentSpeedProbe(row.recorded_at ?? null))),
  };
}

function main() {
  const source = selectSpreadsheetSource();
  const { models, benchmarkScores, speedData } = licensedRowsOnly(source);
  const modelIds = new Set(models.map((model) => model.id));
  const publicBenchmarkScores = benchmarkScores.flatMap((row) => {
    if (!modelIds.has(row.model_id)) return [];
    const evidence = findVerifiedBenchmarkScoreEvidence(row);
    const provenance = assessBenchmarkProvenance(
      row,
      { id: row.benchmark_id, url: null },
    );
    return evidence && provenance.rankable ? [{ row, evidence }] : [];
  });
  console.log('Generating model comparison spreadsheet...\n');
  console.log(`  Source: ${source.label} (${models.length} public models)`);
  console.log(`  Benchmark evidence: ${publicBenchmarkScores.length}/${benchmarkScores.length} exact, current rows`);

  const scoreMap = new Map<string, Record<string, number>>();
  const evidenceMap = new Map<string, Record<string, VerifiedBenchmarkScoreEvidence>>();
  for (const { row, evidence } of publicBenchmarkScores) {
    if (!scoreMap.has(row.model_id)) scoreMap.set(row.model_id, {});
    scoreMap.get(row.model_id)![row.benchmark_id] = row.score;
    if (!evidenceMap.has(row.model_id)) evidenceMap.set(row.model_id, {});
    evidenceMap.get(row.model_id)![row.benchmark_id] = evidence;
  }

  const speedMap = new Map<string, any>();
  for (const s of speedData) {
    speedMap.set(s.model_id, s);
  }

  // All benchmark IDs we'll include as columns
  const benchmarkIds = [...new Set(publicBenchmarkScores.map(({ row }) => row.benchmark_id))].sort();

  // CSV headers
  const headers = [
    'Model', 'Provider', 'Category', 'Status', 'Model Quality (not published)', 'Input or unit price (USD)', 'Output price (USD)', 'Price unit',
    'Context Window', 'Max Output', 'Speed (tok/s)', 'TTFT (ms)',
    'Open Source', 'Modality', 'API Available', 'Released',
    ...benchmarkIds.map(b => b.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase())),
    'Benchmark Evidence (JSON)', 'Benchmark Value (not evaluated in this export)', 'Pricing Source', 'Last Updated', 'Price tier', 'Price freshness',
  ];

  // Build rows
  const rows: string[][] = [];
  const jsonRows: any[] = [];

  for (const rawModel of models) {
    const m = applyModelFieldEvidence(rawModel);
    const scores = scoreMap.get(m.id) || {};
    const evidence = evidenceMap.get(m.id) || {};
    const speed = speedMap.get(m.id);
    // A retired or redirected model is not on sale, so the downloads carry no
    // price for it. Its own page keeps the last recorded price as history.
    const offered = !m.retirement;
    const inputPrice = offered ? toNumber(m.input_price) : null;
    const outputPrice = offered ? toNumber(m.output_price) : null;

    const row = [
      m.name || '',
      m.provider_name || m.provider_id || '',
      m.category || '',
      m.status || '',
      '',
      offered ? String(m.input_price ?? '') : '',
      offered ? String(m.output_price ?? '') : '',
      modelUnits(m.category, m.modality).priceUnit,
      String(m.context_window ?? ''),
      String(m.max_output ?? ''),
      speed?.tps ? String(Math.round(speed.tps)) : '',
      speed?.ttft ? String(Math.round(speed.ttft)) : '',
      m.open_source == null ? 'Unverified' : toBoolean(m.open_source) ? 'Yes' : 'No',
      m.modality ?? 'Unverified',
      toBoolean(m.api_available) === true ? 'Yes' : (toBoolean(m.api_available) === false ? 'No' : 'Unverified'),
      m.released || '',
      ...benchmarkIds.map(b => scores[b] != null ? String(scores[b]) : ''),
      Object.keys(evidence).length > 0 ? JSON.stringify(evidence) : '',
      '',
      m.pricing_source || '',
      m.pricing_updated || '',
      offered ? m.token_price_citation?.tier ?? '' : '',
      offered && m.token_price_citation ? (m.token_price_citation.stale ? 'Stale' : 'Current') : '',
    ];

    rows.push(row);

    // Also build JSON version for web table
    jsonRows.push({
      id: m.id,
      model: m.name,
      provider: m.provider_name || m.provider_id,
      category: m.category || null,
      status: m.status || null,
      price_unit: modelUnits(m.category, m.modality).priceUnit,
      lifecycle: m.retirement,
      quality_score: null,
      quality_score_state: 'suppressed_untraceable',
      input_price: inputPrice,
      output_price: outputPrice,
      context_window: m.context_window,
      max_output: m.max_output,
      field_states: m.field_states,
      speed_tps: speed?.tps ? Math.round(speed.tps) : null,
      ttft_ms: speed?.ttft ? Math.round(speed.ttft) : null,
      open_source: m.open_source == null ? null : toBoolean(m.open_source) === true,
      modality: m.modality ?? null,
      api_available: toBoolean(m.api_available),
      released: m.released,
      benchmarks: Object.keys(scores).length > 0 ? scores : null,
      benchmark_evidence: Object.keys(evidence).length > 0
        ? Object.fromEntries(Object.entries(evidence).map(([benchmarkId, entry]) => [
          benchmarkId,
          {
            score: entry.score,
            source: entry.source,
            source_url: entry.sourceUrl,
            measured_at: entry.measuredAt,
            evidence_note: entry.evidenceNote,
            evidence_state: 'verified-row',
          },
        ]))
        : null,
      value_score: null,
      pricing_source: m.pricing_source,
      token_price_citation: m.token_price_citation,
      last_updated: m.pricing_updated,
    });
  }

  // Write CSV
  const outputDir = path.join(process.cwd(), process.argv.includes('--dist') ? 'dist' : 'public', 'data');
  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

  const escapeCsv = (val: string) => {
    if (val.includes(',') || val.includes('"') || val.includes('\n')) {
      return '"' + val.replace(/"/g, '""') + '"';
    }
    return val;
  };

  const csvContent = [
    headers.map(escapeCsv).join(','),
    ...rows.map(row => row.map(escapeCsv).join(',')),
  ].join('\n');

  const csvPath = path.join(outputDir, 'ai-models-comparison.csv');
  fs.writeFileSync(csvPath, csvContent, 'utf8');
  console.log(`  CSV: ${csvPath} (${models.length} models)`);

  // Write JSON for web consumption
  const jsonData = {
    generated: new Date().toISOString(),
    model_count: models.length,
    active_model_count: jsonRows.filter(model => model.status === 'active').length,
    tracking_model_count: jsonRows.filter(model => model.status === 'tracking').length,
    benchmark_types: benchmarkIds,
    benchmark_policy: {
      evidence_state: 'exact-reviewed-row',
      // Counts cover every raw row, including rows held back because their source is
      // blocked (hub #1569), so the publication gate's cache totals still match.
      raw_score_count: source.benchmarkScores.length,
      rankable_score_count: publicBenchmarkScores.length,
      quarantined_score_count: source.benchmarkScores.length - publicBenchmarkScores.length,
    },
    models: jsonRows,
  };

  const jsonPath = path.join(outputDir, 'ai-models-comparison.json');
  fs.writeFileSync(jsonPath, JSON.stringify(jsonData, null, 2), 'utf8');
  console.log(`  JSON: ${jsonPath}`);

  // Also write a latest symlink
  fs.writeFileSync(path.join(outputDir, 'models-latest.json'), JSON.stringify(jsonData), 'utf8');

  source.close();
  console.log(`\n  ${models.length} models exported with ${benchmarkIds.length} benchmark columns and row-level evidence`);
  console.log('  Done.');
}

main();
