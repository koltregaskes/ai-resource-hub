import { readFileSync } from 'node:fs';
import { getBenchmarks, getBenchmarkScores, getModels } from '../db/pg-cache';
import { getMetaLeaderboard } from './hub-dashboard';
import { getModelPrices, rateWindow, todayUtcIso } from './model-prices';
import { isPubliclyVerifiedModel } from './model-verification';
import { isBlockedSource } from './source-policy';
import type { FrontierModel } from '../lib/frontier';

interface PriceRecord {
  model_id: string;
  input_price: number;
  output_price: number;
  source: string;
  recorded_at: string;
}

interface SpeedRecord {
  model_id: string;
  provider_id: string;
  speed: number;
  ttft_ms: number;
  output_tokens: number;
  source: string;
  protocol: string;
  provider_endpoint: string;
  recorded_at: string;
}

const probeEndpoints: Record<string, string> = {
  openai: 'https://api.openai.com/v1/chat/completions',
  google: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:streamGenerateContent',
  xai: 'https://api.x.ai/v1/chat/completions',
  minimax: 'https://api.minimax.io/v1/chat/completions',
};

interface CreativeRecord {
  model_name: string;
  model_maker: string;
  model_url: string | null;
  category: string;
  source_name: string;
  source_url: string | null;
}

function readCache<T>(name: string): T {
  return JSON.parse(readFileSync(`data/pg-cache/${name}.json`, 'utf8')) as T;
}

// Match the official source to the model's lab. Aggregator rates and similarly
// named endpoints may represent different products, tiers or hosting routes.
const officialSources: Record<string, Record<string, string>> = {
  openai: { 'openai.com/api/pricing': 'https://openai.com/api/pricing/' },
  anthropic: { 'anthropic.com/pricing': 'https://www.anthropic.com/pricing' },
  google: { 'ai.google.dev/pricing': 'https://ai.google.dev/gemini-api/docs/pricing' },
  mistral: { 'mistral.ai/pricing': 'https://mistral.ai/pricing' },
  xai: { 'docs.x.ai': 'https://docs.x.ai/developers/models' },
};

function httpsUrl(value: string | null | undefined) {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

const categories: Record<string, string> = {
  image_generation: 'Text-to-image',
  video_generation: 'Video generation',
  voice_tts: 'Text-to-speech',
  music_generation: 'Music generation',
  image_editing: 'Image editing',
  upscaling: 'Upscaling',
  '3d_generation': '3D generation',
};

function getCreativeStrip() {
  const items = readCache<CreativeRecord[]>('creative_benchmarks')
    .filter((row) => row.source_name === 'Expert Review' && !isBlockedSource(row.source_name, row.source_url));
  return Object.entries(categories).flatMap(([category, label]) => {
    const examples = items.filter((row) => row.category === category).map((row) => ({
      name: row.model_name, maker: row.model_maker, url: httpsUrl(row.model_url),
    })).sort((a, b) => a.name.localeCompare(b.name));
    return examples.length ? [{ label, examples }] : [];
  });
}

export function getFrontierData() {
  const snapshot = readCache<{ generated_at: string }>('_meta').generated_at.slice(0, 10);
  const today = todayUtcIso();
  const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(date)) && date <= today;
  const registry = getModels();
  const catalogue = registry.filter((row) => row.category === 'llm' && isPubliclyVerifiedModel(row));
  const labs = new Map(registry.map((row) => [row.id, row.provider_id]));
  const composites = new Map(getMetaLeaderboard(Infinity).map((row) => [row.id, row.metaScore]));
  const definitions = getBenchmarks().map(({ id, name, higher_is_better }) => ({ id, name, higher: Boolean(higher_is_better) }));
  const scores = new Map<string, FrontierModel['scores']>();
  for (const row of getBenchmarkScores()) {
    const url = httpsUrl(row.source_url);
    if (!url || !row.measured_at || !Number.isFinite(row.score)) continue;
    const entries = scores.get(row.model_id) ?? {};
    if (!entries[row.benchmark_id] || row.measured_at > entries[row.benchmark_id].date) {
      entries[row.benchmark_id] = { value: row.score, date: row.measured_at, url };
      scores.set(row.model_id, entries);
    }
  }

  const recordedPrices = readCache<PriceRecord[]>('price_history').flatMap((row) => {
    const url = officialSources[labs.get(row.model_id) ?? '']?.[row.source];
    const date = row.recorded_at.slice(0, 10);
    if (!url || !validDate(date) || ![row.input_price, row.output_price].every((price) => Number.isFinite(price) && price >= 0)
      || row.input_price + row.output_price === 0) return [];
    return [{ ...row, date, url, input: row.input_price, output: row.output_price }];
  });
  const prices = new Map<string, (typeof recordedPrices)[number]>();
  for (const row of recordedPrices) {
    const previous = prices.get(row.model_id);
    if (!previous || row.recorded_at > previous.recorded_at) prices.set(row.model_id, row);
  }

  const official = getModelPrices().rows;
  const reviewed = new Map<string, typeof official>();
  for (const row of official) {
    if (row.unit !== 'usd_per_1m_tokens' || rateWindow(row, today) !== 'current') continue;
    const rows = reviewed.get(row.model_id) ?? [];
    rows.push(row);
    reviewed.set(row.model_id, rows);
  }

  const measurements = readCache<SpeedRecord[]>('first_party_speed');
  const comparableSpeed = new Map<string, SpeedRecord>();
  let permittedSpeedRows = 0;
  const now = Date.now();
  const earliest = now - 30 * 86_400_000;
  for (const row of measurements) {
    const measuredAt = Date.parse(row.recorded_at);
    if (row.source !== 'airh-first-party-probe' || row.protocol !== 'stream-text-60-v1'
      || row.provider_id !== labs.get(row.model_id) || row.provider_endpoint !== probeEndpoints[row.provider_id]
      || !Number.isFinite(row.speed) || row.speed <= 0
      || !Number.isInteger(row.ttft_ms) || row.ttft_ms <= 0
      || !Number.isInteger(row.output_tokens) || row.output_tokens < 2 || row.output_tokens > 60
      || !Number.isFinite(measuredAt) || measuredAt < earliest || measuredAt > now) continue;
    permittedSpeedRows++;
    const previous = comparableSpeed.get(row.model_id);
    if (!previous || row.recorded_at > previous.recorded_at) comparableSpeed.set(row.model_id, row);
  }

  const models: FrontierModel[] = catalogue.map((row) => {
    const candidates = reviewed.get(row.id);
    const rate = candidates?.length === 1 ? candidates[0] : null;
    const { input, output } = rate?.prices ?? {};
    const history = prices.get(row.id);
    const price = candidates
      ? rate?.status === 'verified' && rate.rate_status.input === 'verified' && rate.rate_status.output === 'verified'
        && input != null && output != null
        ? { input, output, date: rate.checked_at, url: rate.source_url, variant: rate.variant } : null
      : history ? { input: history.input, output: history.output, date: history.date, url: history.url } : null;
    const speed = comparableSpeed.get(row.id);
    return {
      id: row.id, name: row.name, provider: row.provider_name,
      colour: /^#[0-9a-f]{6}$/i.test(row.provider_colour) ? row.provider_colour : '#edb583',
      open: Boolean(row.open_source), composite: composites.get(row.id) ?? null,
      price, speed: speed ? { value: speed.speed, date: speed.recorded_at.slice(0, 10), source: speed.source, endpoint: speed.provider_endpoint, ttftMs: speed.ttft_ms } : null,
      scores: scores.get(row.id) ?? {},
    };
  }).sort((a, b) => (b.composite ?? -1) - (a.composite ?? -1) || a.name.localeCompare(b.name));

  return {
    snapshot, models, definitions, creative: getCreativeStrip(),
    historicOpus: getHistoricOpus(recordedPrices, registry),
    speedAudit: { cached: measurements.length, eligible: permittedSpeedRows },
  };
}

function getHistoricOpus(
  rows: Array<PriceRecord & { date: string; input: number; output: number }>,
  registry: ReturnType<typeof getModels>,
) {
  const ids = ['claude-opus-4', 'claude-opus-4.5', 'claude-opus-4.6'];
  const byDay = new Map<string, Map<string, (typeof rows)[number]>>();
  for (const row of rows) {
    if (!ids.includes(row.model_id) || row.source !== 'anthropic.com/pricing') continue;
    const day = byDay.get(row.date) ?? new Map();
    const previous = day.get(row.model_id);
    if (!previous || row.recorded_at > previous.recorded_at) day.set(row.model_id, row);
    byDay.set(row.date, day);
  }
  const cohort = [...byDay].sort(([a], [b]) => b.localeCompare(a)).find(([, day]) => day.size === ids.length);
  if (!cohort) return null;
  const [date, entries] = cohort;
  return {
    date,
    rows: ids.map((id) => ({
      name: registry.find((model) => model.id === id)?.name ?? id,
      released: registry.find((model) => model.id === id)?.released ?? '',
      input: entries.get(id)!.input, output: entries.get(id)!.output,
    })),
  };
}
