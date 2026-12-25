import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BENCHMARK_EVIDENCE_MAX_AGE_DAYS } from '../../src/data/benchmark-provenance';
import type { VerifiedBenchmarkScoreEvidence } from '../benchmark-score-evidence';

export const EPOCH_DATA_URL = 'https://epoch.ai/data/benchmark_data.zip';
export const EPOCH_TRACKS = [
  ['gpqa-diamond', 'gpqa_diamond.csv', 'GPQA Diamond', 'reasoning'],
  ['frontiermath-tiers-1-3-v2', 'frontiermath_tiers_1_3_v2.csv', 'FrontierMath Tiers 1–3 v2', 'reasoning'],
  ['frontiermath-tier-4-v2', 'frontiermath_tier_4_v2.csv', 'FrontierMath Tier 4 v2', 'reasoning'],
  ['simpleqa-verified', 'simpleqa_verified.csv', 'SimpleQA Verified', 'knowledge'],
  ['ebr-bench', 'ebr_bench.csv', 'EBR-bench', 'reasoning'],
  ['swe-bench-verified', 'swe_bench_verified.csv', 'SWE-bench Verified', 'coding'],
] as const;

const MODEL_OVERRIDES: Record<string, string> = {
  'claude-fable-5-1': 'claude-fable-5.1',
  'claude-fable-5-2': 'claude-fable-5.2',
  'minimax-m-4': 'minimax-m4',
};

function normaliseName(name: string): string {
  return name.normalize('NFKC').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// Epoch appends the setting it ran: an effort level, or a thinking budget such as _32K.
const SETTING_SUFFIX = /_(?:none|minimal|low|medium|high|xhigh|max|default|\d+K)$/i;
const SNAPSHOT_SUFFIX = /^(.+)-(\d{4})-?(\d{2})-?(\d{2})$/;
const SNAPSHOT_WINDOW_MS = 31 * 86_400_000;
// The vendor re-points these names at newer snapshots, so a dated result cannot be tied to the entry.
const ROLLING_NAMES = new Set(['qwen-plus', 'qwen3-max']);

export function createBenchmarkModelMatcher(models: { id: string; name: string; released?: string | null }[]) {
  const ids = new Set(models.map(({ id }) => id));
  const released = new Map(models.map((model) => [model.id, Date.parse(model.released ?? '')]));
  const names = new Map<string, Set<string>>();
  for (const { id, name } of models) {
    for (const alias of [id, name]) {
      const key = normaliseName(alias);
      const matches = names.get(key) ?? new Set<string>();
      matches.add(id);
      names.set(key, matches);
    }
  }

  const lookup = (candidate: string): string | null => {
    const key = normaliseName(candidate);
    const override = MODEL_OVERRIDES[key];
    if (override && ids.has(override)) return override;
    const matches = names.get(key);
    return matches?.size === 1 ? [...matches][0] : null;
  };

  return (rawName: string): string | null => {
    const name = rawName.trim().split('/').at(-1) ?? '';
    const bareName = name.replace(SETTING_SUFFIX, '');
    const exact = lookup(name) ?? lookup(bareName);
    if (exact) return exact;
    // A dated snapshot is the catalogue model only if it is dated around that model's release.
    // A later or earlier snapshot of the same family stays unmatched.
    const dated = SNAPSHOT_SUFFIX.exec(bareName);
    if (!dated) return null;
    const [, family, year, month, day] = dated;
    const id = lookup(family);
    const gap = Math.abs(Date.parse(`${year}-${month}-${day}`) - (released.get(id ?? '') ?? Number.NaN));
    return id && !ROLLING_NAMES.has(id) && gap <= SNAPSHOT_WINDOW_MS ? id : null;
  };
}

export function parseBenchmarkCsv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < csv.length; index++) {
    const char = csv[index];
    if (char === '"') {
      if (quoted && csv[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && (char === ',' || char === '\n')) {
      row.push(field);
      field = '';
      if (char === '\n') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (quoted || char !== '\r') {
      field += char;
    }
  }
  if (quoted) throw new Error('Unclosed quoted CSV field');
  row.push(field);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

export type BenchmarkResult = { scores: VerifiedBenchmarkScoreEvidence[]; unmapped: string[]; rejected: number };
type MatchModel = ReturnType<typeof createBenchmarkModelMatcher>;
type EpochTrack = typeof EPOCH_TRACKS[number];

function preferred(a: VerifiedBenchmarkScoreEvidence, b: VerifiedBenchmarkScoreEvidence): boolean {
  return a.measuredAt > b.measuredAt || (a.measuredAt === b.measuredAt && a.sourceUrl < b.sourceUrl);
}

/**
 * Epoch tests one model at several effort settings. A later run of the same
 * setting replaces an earlier one; across settings the highest score is shown,
 * so a low-effort rerun cannot stand in for the model. A run too old to be shown
 * never wins over one that can be, or the model would drop off the page.
 */
export function bestRunPerModel(rows: VerifiedBenchmarkScoreEvidence[], now = new Date()): VerifiedBenchmarkScoreEvidence[] {
  const oldestShown = now.getTime() - BENCHMARK_EVIDENCE_MAX_AGE_DAYS * 86_400_000;
  const shown = (row: VerifiedBenchmarkScoreEvidence) => Date.parse(row.measuredAt) >= oldestShown;
  const beats = (a: VerifiedBenchmarkScoreEvidence, b: VerifiedBenchmarkScoreEvidence) => {
    if (shown(a) !== shown(b)) return shown(a);
    return a.score > b.score || (a.score === b.score && preferred(a, b));
  };
  const settings = new Map<string, VerifiedBenchmarkScoreEvidence>();
  for (const row of rows) {
    const key = JSON.stringify([row.modelId, row.benchmarkId, row.modelVersion]);
    const previous = settings.get(key);
    if (!previous || preferred(row, previous)) settings.set(key, row);
  }
  const best = new Map<string, VerifiedBenchmarkScoreEvidence>();
  for (const row of settings.values()) {
    const key = JSON.stringify([row.modelId, row.benchmarkId]);
    const previous = best.get(key);
    if (!previous || beats(row, previous)) best.set(key, row);
  }
  return [...best.values()];
}

export function parseEpochResults(csv: string, [benchmarkId, file]: EpochTrack, matchModel: MatchModel, now: Date): BenchmarkResult {
  const [columns, ...records] = parseBenchmarkCsv(csv);
  const required = ['Model version', 'Best score (across scorers)', 'Started at', 'id', 'Log viewer', 'stderr'];
  const indexes = required.map((column) => columns?.indexOf(column) ?? -1);
  if (indexes.includes(-1)) throw new Error(`Unexpected Epoch AI CSV columns in ${file}`);
  const scores: VerifiedBenchmarkScoreEvidence[] = [];
  const unmapped = new Set<string>();
  let rejected = 0;
  let unreadable = 0;
  for (const record of records) {
    const [name, rawScore, startedAt, runId, logViewer, rawStderr] = indexes.map((index) => record[index]?.trim() ?? '');
    const timestamp = Date.parse(startedAt);
    const score = Number(rawScore);
    if (!name || !rawScore || !Number.isFinite(score) || score < 0 || score > 1 ||
        !Number.isFinite(timestamp) || !/^[a-zA-Z0-9_-]+$/.test(runId)) {
      rejected++;
      unreadable++;
      continue;
    }
    if (timestamp > now.getTime()) {
      rejected++;
      continue;
    }
    const modelId = matchModel(name);
    if (!modelId) {
      unmapped.add(name);
      continue;
    }
    const stderr = Number(rawStderr);
    scores.push({
      modelId,
      benchmarkId,
      score: Number((100 * score).toFixed(8)),
      modelVersion: name,
      ...(rawStderr && stderr > 0 && stderr <= 1 ? { stderr: Number((100 * stderr).toFixed(8)) } : {}),
      source: 'Epoch AI',
      sourceUrl: logViewer.startsWith('https://logs.epoch.ai/inspect-viewer/')
        ? logViewer
        : `${EPOCH_DATA_URL}#${file}/${runId}`,
      measuredAt: new Date(timestamp).toISOString(),
      evidenceNote: `Epoch AI, Capabilities & benchmarking (CC BY 4.0), ${file}, run ${runId}, ${name}. Best score across scorers; date is the evaluation start.`,
    });
  }
  // A few rows lack a start time. Many unreadable rows means the file has changed.
  if (unreadable > records.length / 10) {
    throw new Error(`Unexpected Epoch AI data in ${file}: ${unreadable} of ${records.length} rows unreadable`);
  }
  return { scores: bestRunPerModel(scores, now), unmapped: [...unmapped].sort(), rejected };
}

export async function fetchBenchmarkData(url: string): Promise<Response> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    headers: { 'User-Agent': 'The-AI-Resource-Hub-Bot/1.0 (https://theairesourcehub.com)' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
  return response;
}

export async function collectEpochResults(matchModel: MatchModel, now: Date): Promise<BenchmarkResult> {
  const temp = mkdtempSync(path.join(tmpdir(), 'airh-epoch-'));
  try {
    const archive = path.join(temp, 'benchmarks.zip');
    const response = await fetchBenchmarkData(EPOCH_DATA_URL);
    writeFileSync(archive, new Uint8Array(await response.arrayBuffer()));
    const batches = EPOCH_TRACKS.map((track) => {
      const batch = parseEpochResults(
        execFileSync('unzip', ['-p', archive, track[1]], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }),
        track, matchModel, now,
      );
      if (!batch.scores.length) throw new Error(`No usable Epoch AI rows in ${track[1]}`);
      return batch;
    });
    return {
      scores: batches.flatMap(({ scores }) => scores),
      unmapped: [...new Set(batches.flatMap(({ unmapped }) => unmapped))].sort(),
      rejected: batches.reduce((total, batch) => total + batch.rejected, 0),
    };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const DUELLAB_ORIGIN = 'https://benchmarks.duellab.org';
export const DUELLAB_INDEX = `${DUELLAB_ORIGIN}/leaderboard.json`;
export const DUELLAB_BENCHMARK_ID = 'duellab-gamebench-2';

interface DuelLabRow {
  model_display_name?: string;
  canonical_public_row_identity?: string;
  last_measured_at?: string;
  ranking_status?: string;
  score?: number;
}

interface DuelLabOverall {
  public_release_id?: string;
  track_id?: string;
  rows?: DuelLabRow[];
}

export function parseDuelLabResults(data: DuelLabOverall, releaseId: string, sourceUrl: string, matchModel: MatchModel, now: Date): BenchmarkResult {
  if (data.public_release_id !== releaseId || data.track_id !== 'overall' || !Array.isArray(data.rows)) {
    throw new Error('DuelLab overall results do not match the public release');
  }

  const scores: VerifiedBenchmarkScoreEvidence[] = [];
  const unmapped = new Set<string>();
  let rejected = 0;
  for (const row of data.rows) {
    const name = row.model_display_name;
    const timestamp = Date.parse(row.last_measured_at ?? '');
    const score = row.score;
    if (row.ranking_status !== 'ranked' || !name || typeof score !== 'number' ||
        !Number.isFinite(score) || score < 0 || score > 100 || !row.canonical_public_row_identity ||
        !Number.isFinite(timestamp) || timestamp > now.getTime()) {
      rejected++;
      continue;
    }
    const modelId = matchModel(name);
    if (!modelId) {
      unmapped.add(name);
      continue;
    }
    scores.push({
      modelId,
      benchmarkId: DUELLAB_BENCHMARK_ID,
      score,
      source: 'DuelLab',
      sourceUrl: `${sourceUrl}#${encodeURIComponent(row.canonical_public_row_identity)}`,
      measuredAt: new Date(timestamp).toISOString(),
      evidenceNote: `DuelLab GameBench 2 (CC BY 4.0), ${releaseId}, overall row for ${name}. Date is the last measured match in the row.`,
    });
  }
  return { scores, unmapped: [...unmapped].sort(), rejected };
}

export async function collectDuelLabResults(matchModel: MatchModel, now: Date): Promise<BenchmarkResult> {
  const index = await (await fetchBenchmarkData(DUELLAB_INDEX)).json();
  const releaseId = index?.public_release_id;
  const file = Array.isArray(index?.parts)
    ? index.parts.find((part: { path?: string }) => part.path === 'leaderboard/overall.json')
    : null;
  if (typeof releaseId !== 'string' || !/^gb2-\d{8}-[a-f0-9]{12}$/.test(releaseId) || !file) {
    throw new Error('Unexpected DuelLab release index');
  }
  const url = `${DUELLAB_ORIGIN}/releases/${releaseId}/leaderboard/overall.json`;
  const bytes = await (await fetchBenchmarkData(url)).text();
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
    throw new Error('DuelLab overall results failed the release checksum');
  }
  return parseDuelLabResults(JSON.parse(bytes), releaseId, url, matchModel, now);
}

export const SHIP_SENSE_URL = 'https://raw.githubusercontent.com/dkships/ship-sense/main/leaderboard.json';
export const SHIP_SENSE_BENCHMARK_ID = 'ship-sense';

interface ShipSenseRun {
  run_id: string;
  run_date: string;
  version?: string;
  models: {
    name: string;
    label: string;
    bench_version?: string;
    is_baseline?: boolean;
    ranked_eligible?: boolean;
    score?: { value?: number };
  }[];
}

export function parseShipSenseResults(data: { eval?: string; runs?: ShipSenseRun[] }, matchModel: MatchModel, now: Date): BenchmarkResult {
  if (data.eval !== 'ship-sense' || !Array.isArray(data.runs)) throw new Error('Unexpected Ship Sense result file');
  const latest = data.runs.filter((run) =>
    /^\d{4}-\d{2}-\d{2}$/.test(run.run_date) && Date.parse(run.run_date) <= now.getTime(),
  ).sort((a, b) => b.run_date.localeCompare(a.run_date) || b.run_id.localeCompare(a.run_id, undefined, { numeric: true }))[0];
  if (!latest?.version || !Array.isArray(latest.models)) throw new Error('Ship Sense has no dated versioned run');

  const scores: VerifiedBenchmarkScoreEvidence[] = [];
  const unmapped = new Set<string>();
  let rejected = 0;
  for (const row of latest.models) {
    const score = row.score?.value;
    if (row.is_baseline || !row.ranked_eligible || row.bench_version !== latest.version ||
        typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100) {
      rejected++;
      continue;
    }
    const modelId = matchModel(row.label) ?? matchModel(row.name);
    if (!modelId) {
      unmapped.add(row.label);
      continue;
    }
    scores.push({
      modelId,
      benchmarkId: SHIP_SENSE_BENCHMARK_ID,
      score,
      source: 'Ship Sense',
      sourceUrl: `${SHIP_SENSE_URL}#${encodeURIComponent(latest.run_id)}/${encodeURIComponent(row.name)}`,
      measuredAt: new Date(latest.run_date).toISOString(),
      evidenceNote: `Ship Sense by dkships (MIT), ${latest.run_id}, ${row.label}. Date is the published scoring run, which may regrade saved responses.`,
    });
  }
  return { scores, unmapped: [...unmapped].sort(), rejected };
}

export async function collectShipSenseResults(matchModel: MatchModel, now: Date): Promise<BenchmarkResult> {
  return parseShipSenseResults(await (await fetchBenchmarkData(SHIP_SENSE_URL)).json(), matchModel, now);
}
