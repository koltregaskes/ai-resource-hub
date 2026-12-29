import type { ModelVerification } from './model-verification';
import type { TokenPriceCitation } from './model-prices';
import { getRankableModelsByCategory } from '../db/pg-cache';
import { loadNewsItems } from './news-digests';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { getRecentSpeedProbes } from './speed-provenance';
import { benchmarkFreshness } from './benchmark-freshness';
import { COMPOSITE_MEASUREMENT_MAX_AGE_DAYS } from './benchmark-provenance';
import { blogPostHref, blogPosts } from './blog-posts';

import {
  getAIJobsOverview,
  getBenchmarks,
  getBenchmarkScores,
  getLastScrapeTime,
  getLLMModelsFromDB,
  getRecentModels,
} from '../db/queries';

type BenchmarkDefinition = ReturnType<typeof getBenchmarks>[number];
type BenchmarkScoreRow = ReturnType<typeof getBenchmarkScores>[number];
type RecentModel = ReturnType<typeof getRecentModels>[number];
type JobsOverview = ReturnType<typeof getAIJobsOverview>;

interface CacheReport {
  id: string;
  name: string;
  publisher: string;
  frequency: string;
  category: string;
  url: string;
  updated_at: string | null;
}

interface CacheEvent {
  id: string;
  name: string;
  category: string;
  url: string;
  date_start: string | null;
  updated_at: string | null;
}

interface CacheScrapeLog {
  id: number;
  scraper: string;
  status: string;
  models_updated: number | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
}

interface ParsedDigestEntry {
  id: string;
  title: string;
  url: string;
  source: string;
  summary: string;
  score: number | null;
  publishedDate: string | null;
  digestDate: string;
  tags: string[];
}

export interface LatestDigest {
  digestDate: string;
  storyCount: number | null;
  sourceCount: number | null;
  entries: ParsedDigestEntry[];
}

export interface MetaLeaderboardEntry {
  id: string;
  name: string;
  provider: string;
  providerColour: string;
  status: string;
  metaScore: number;
  benchmarkScore: number;
  qualityScore: null;
  freshnessScore: number;
  benchmarkCount: number;
  availableBenchmarkCount: number;
  oldestMeasurementAt: string | null;
  latestMeasurementAt: string | null;
  coverageRatio: number;
  bestFor: string;
  modelVerification: ModelVerification | null;
  inputPrice: number | null;
  outputPrice: number | null;
  tokenPriceCitation: TokenPriceCitation | null;
  contextWindow: number;
  speed: number;
  valueScore: number;
  released: string | null;
  openSource: boolean;
  apiAvailable: boolean;
  modality: string[];
}

export interface FrontierNowEntry {
  id: string;
  name: string;
  provider: string;
  providerColour: string;
  status: string;
  released: string | null;
  inputPrice: number | null;
  outputPrice: number | null;
  tokenPriceCitation: TokenPriceCitation | null;
  contextWindow: number;
  speed: number;
  qualityScore: null;
  benchmarkCount: number;
  coverageRatio: number;
  openSource: boolean;
  apiAvailable: boolean;
  modality: string[];
  evidenceLabel: string;
  evidenceState: 'scored' | 'partial' | 'tracking';
}

export interface AgiFrontierPoint {
  label: string;
  modelId: string;
  modelName: string;
  released: string;
  score: number;
  benchmarkCount: number;
}

export interface AgiOverview {
  frontierPoints: AgiFrontierPoint[];
  currentLeader: AgiFrontierPoint | null;
  twelveMonthGain: number;
  strongestBenchmark: { name: string; score: number } | null;
  updatedAt: string | null;
}

export interface DataPulseEntry {
  attemptedAt?: string | null;
  sourceVerifiedAt?: string | null;
  id: string;
  label: string;
  note: string;
  updatedAt: string | null;
  href: string;
}

export type ActivityCategory = 'site' | 'models' | 'data' | 'digest' | 'jobs' | 'blog';

export interface ActivityEntry {
  id: string;
  date: string;
  category: ActivityCategory;
  title: string;
  detail: string;
  href: string | null;
  /** Visible ticker chip. Editorial posts use Essay, Explainer, and the other blog types. */
  typeLabel?: string;
  internal?: true;
}

export const ACTIVITY_TYPE_LABELS: Record<ActivityCategory, string> = {
  site: 'Site',
  models: 'Models',
  data: 'Data',
  digest: 'Digest',
  jobs: 'Jobs',
  blog: 'Blog',
};

export function activityTypeLabel(entry: Pick<ActivityEntry, 'category' | 'typeLabel'>): string {
  return entry.typeLabel ?? ACTIVITY_TYPE_LABELS[entry.category];
}

export function pinActivity<T extends { href: string | null }>(items: T[], pinned: T | null, limit: number): T[] {
  const trimmed = items.slice(0, limit);
  if (!pinned?.href) return trimmed;
  if (trimmed.some((item) => item.href === pinned.href)) return trimmed;
  if (trimmed.length < limit) return [...trimmed, pinned];
  return [...trimmed.slice(0, limit - 1), pinned];
}

const CACHE_DIR = path.join(process.cwd(), 'data', 'pg-cache');
const AGI_BENCHMARK_WEIGHTS: Record<string, number> = {
  'arc-agi': 1.6,
  'gpqa-diamond': 1.5,
  'humanitys-last-exam': 1.5,
  'mmlu-pro': 1.2,
  'swe-bench-verified': 1.2,
  'chatbot-arena-elo': 1.0,
};

const BEST_FOR_LABELS: Record<string, string> = {
  coding: 'Coding',
  conversational: 'Chat',
  knowledge: 'General use',
  math: 'Math',
  multimodal: 'Multimodal',
  reasoning: 'Reasoning',
  safety: 'Safety',
  vision: 'Vision',
};

const FRONTIER_NOW_PRIORITY_IDS = [
  'claude-opus-5',
  'gpt-5.6-sol',
  'claude-fable-5',
  'gemini-3.6-flash',
  'claude-sonnet-5',
  'gpt-5.6-terra',
  'gpt-5.5',
  'claude-opus-4.8',
  'gemini-3.5-flash',
  'gpt-5.4',
  'grok-4.20',
  'qwen3.6-plus',
] as const;

const SCRAPER_ACTIVITY_LABELS: Record<string, { title: string; detail: string; href: string; internal?: true }> = {
  'quality-scores': {
    internal: true,
    title: 'Recomputed internal benchmark aggregates',
    detail: 'Refreshed the remediation layer; public rankings still require row-level provenance and current dates.',
    href: '/leaderboard/',
  },
  'official-pricing': {
    internal: true,
    title: 'Applied curated catalogue prices',
    detail: 'Filled price gaps from the hand-checked model catalogue. No pricing page was fetched; live prices were kept.',
    href: '/compare/llm/',
  },
  'pricing:openrouter': {
    title: 'Pulled latest OpenRouter price index',
    detail: 'Updated comparison data for providers and routed model endpoints.',
    href: '/compare/llm/',
  },
  speed: {
    internal: true,
    title: 'Checked speed data sources',
    detail: 'See the speed comparison for the measurement dates.',
    href: '/speed/',
  },
  'benchmarks:chatbot-arena': {
    internal: true,
    title: 'Attempted Chatbot Arena collection',
    detail: 'Collection attempt only; cached scores and transport success do not verify measurements.',
    href: '/benchmarks/',
  },
  'benchmarks:open-llm-leaderboard': {
    internal: true,
    title: 'Attempted Open LLM benchmark collection',
    detail: 'Collection attempt only; public ranking still requires exact dated evidence.',
    href: '/benchmarks/',
  },
};

const SITE_RELEASES: ActivityEntry[] = [
  {
    id: 'site-release-2026-02-24',
    date: '2026-02-24T10:00:00Z',
    category: 'site',
    title: 'Shipped specialist leaderboards and provider comparison routes',
    detail: 'Added fastest, cheapest, best value, multimodal, context, reasoning, and provider comparison pages.',
    href: '/leaderboard/',
  },
  {
    id: 'site-release-2026-02-22',
    date: '2026-02-22T10:00:00Z',
    category: 'site',
    title: 'Initial public launch of the hub',
    detail: 'Published the first live version with model comparison, benchmarks, pricing, news, tools, and guides.',
    href: '/about/',
  },
];

function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function normaliseDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return `${trimmed}T12:00:00Z`;
  }

  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed.replace(' ', 'T')}Z`;
  }

  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed.replace(' ', 'T')}:00Z`;
  }

  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    return `${trimmed}${trimmed.endsWith('Z') ? '' : 'Z'}`;
  }

  return trimmed;
}

function latestDateTime(...values: Array<string | null | undefined>): string | null {
  const timestamps = values
    .map((value) => normaliseDateTime(value))
    .filter((value): value is string => Boolean(value))
    .sort((a, b) => Date.parse(b) - Date.parse(a));

  return timestamps[0] ?? null;
}

function readCacheArray<T>(name: string): T[] {
  const filePath = path.join(CACHE_DIR, `${name}.json`);
  if (!existsSync(filePath)) return [];
  return JSON.parse(readFileSync(filePath, 'utf8')) as T[];
}

export function getLatestDigest(): LatestDigest | null {
  const items = loadNewsItems();
  if (!items.length) return null;
  const digestDate = items[0].date;
  const day = items.filter((item) => item.date === digestDate);

  return {
    digestDate,
    storyCount: day.length,
    sourceCount: new Set(day.map((item) => item.source)).size,
    entries: day.slice(0, 20).map((item) => ({
      id: item.id,
      title: item.title,
      url: item.url,
      source: item.source,
      summary: item.summary,
      score: item.importance_score ?? null,
      publishedDate: item.publishedAt ?? item.date,
      digestDate,
      tags: item.tags,
    })),
  };
}

function toModalityList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item).trim())
      .filter(Boolean);
  }

  if (typeof value === 'string') {
    return value.split(',').map((item) => item.trim()).filter(Boolean);
  }

  return [];
}

function normaliseBenchmarkScore(score: BenchmarkScoreRow, benchmark: BenchmarkDefinition): number {
  const value = toNumber(score.score);
  const min = toNumber((benchmark as { scale_min?: number | string | null }).scale_min ?? 0);
  const rawMax = toNumber((benchmark as { scale_max?: number | string | null }).scale_max ?? 100);
  const max = rawMax > min ? rawMax : 100;
  const ratio = (value - min) / (max - min);
  const higherIsBetter = benchmark.higher_is_better !== false;
  const scaled = higherIsBetter ? ratio * 100 : (1 - ratio) * 100;
  return Math.max(0, Math.min(100, scaled));
}

function getCategoryLabel(category: string): string {
  return BEST_FOR_LABELS[category] ?? category.replace(/-/g, ' ');
}

function getBestForLabel(categoryScores: Map<string, { total: number; weight: number }>): string {
  let bestCategory = 'reasoning';
  let bestScore = -1;

  for (const [category, value] of categoryScores.entries()) {
    const average = value.weight > 0 ? value.total / value.weight : 0;
    if (average > bestScore) {
      bestScore = average;
      bestCategory = category;
    }
  }

  return getCategoryLabel(bestCategory);
}

function getFreshnessScore(released: string | null | undefined): number {
  if (!released) return 35;

  const releasedAt = Date.parse(released);
  if (!Number.isFinite(releasedAt)) return 35;

  const daysAgo = (Date.now() - releasedAt) / (1000 * 60 * 60 * 24);
  if (daysAgo <= 30) return 100;
  if (daysAgo <= 75) return 95;
  if (daysAgo <= 120) return 90;
  if (daysAgo <= 180) return 82;
  if (daysAgo <= 270) return 68;
  if (daysAgo <= 365) return 55;
  if (daysAgo <= 540) return 40;
  return 24;
}

function getEvidenceFactor(benchmarkCount: number): number {
  if (benchmarkCount >= 7) return 1;
  if (benchmarkCount === 6) return 0.98;
  if (benchmarkCount === 5) return 0.96;
  if (benchmarkCount === 4) return 0.93;
  if (benchmarkCount === 3) return 0.88;
  if (benchmarkCount === 2) return 0.82;
  if (benchmarkCount === 1) return 0.7;
  return 0.5;
}

function getFrontierEvidence(
  benchmarkCount: number,
): Pick<FrontierNowEntry, 'evidenceLabel' | 'evidenceState'> {
  if (benchmarkCount >= 4) {
    return {
      evidenceLabel: `${benchmarkCount} benchmark tracks`,
      evidenceState: 'scored',
    };
  }

  if (benchmarkCount >= 2) {
    return {
      evidenceLabel: `${benchmarkCount} public evals`,
      evidenceState: 'partial',
    };
  }

  if (benchmarkCount === 1) {
    return {
      evidenceLabel: '1 public eval',
      evidenceState: 'partial',
    };
  }

  return {
    evidenceLabel: 'awaiting rankable benchmark evidence',
    evidenceState: 'tracking',
  };
}

export const MIN_EVALUATED_BENCHMARKS = 2;

export interface WithheldCompositeEntry {
  id: string;
  name: string;
  provider: string;
  providerColour: string;
  latestMeasurementAt: string | null;
  oldestMeasurementAt: string | null;
  benchmarkCount: number;
  inWindowBenchmarkCount: number;
  withholdReason: string;
}

function compositeWindowBounds(now = Date.now()): { earliestMeasurement: number; now: number } {
  return {
    earliestMeasurement: now - COMPOSITE_MEASUREMENT_MAX_AGE_DAYS * 86_400_000,
    now,
  };
}

function isMeasurementInCompositeWindow(measuredAt: string | null | undefined, now = Date.now()): boolean {
  const timestamp = Date.parse(measuredAt ?? '');
  const { earliestMeasurement } = compositeWindowBounds(now);
  return timestamp >= earliestMeasurement && timestamp <= now;
}

export function getMetaLeaderboard(limit = 10): MetaLeaderboardEntry[] {
  const models = getRankableModelsByCategory('llm');
  const now = Date.now();
  const benchmarkScores = getBenchmarkScores().filter((row) => (
    row.model_category === 'llm' && isMeasurementInCompositeWindow(row.measured_at, now)
  ));
  const measuredBenchmarkIds = new Set(benchmarkScores.map((row) => row.benchmark_id));
  const benchmarks = getBenchmarks().filter((benchmark) =>
    measuredBenchmarkIds.has(benchmark.id) && toNumber(benchmark.weight) > 0,
  );
  const benchmarkMap = new Map(benchmarks.map((benchmark) => [benchmark.id, benchmark]));
  const totalWeight = benchmarks.reduce((sum, benchmark) => sum + toNumber(benchmark.weight), 0);
  const scoresByModel = new Map<string, BenchmarkScoreRow[]>();
  for (const score of benchmarkScores) {
    if (!scoresByModel.has(score.model_id)) scoresByModel.set(score.model_id, []);
    scoresByModel.get(score.model_id)?.push(score);
  }

  return models
    .map((model): MetaLeaderboardEntry | null => {
      const scores = (scoresByModel.get(model.id) ?? []).filter((row) => benchmarkMap.has(row.benchmark_id));
      const categoryScores = new Map<string, { total: number; weight: number }>();
      let weightedScoreTotal = 0;
      let coveredWeight = 0;

      for (const score of scores) {
        const benchmark = benchmarkMap.get(score.benchmark_id);
        if (!benchmark) continue;

        const weight = toNumber(benchmark.weight);
        const normalized = normaliseBenchmarkScore(score, benchmark);
        weightedScoreTotal += normalized * weight;
        coveredWeight += weight;

        const current = categoryScores.get(benchmark.category) ?? { total: 0, weight: 0 };
        current.total += normalized * weight;
        current.weight += weight;
        categoryScores.set(benchmark.category, current);
      }

      const benchmarkScore = coveredWeight > 0 ? weightedScoreTotal / coveredWeight : 0;
      const coverageRatio = totalWeight > 0 ? coveredWeight / totalWeight : 0;
      const coverageFactor = Math.min(1, coverageRatio / 0.55);
      const freshnessScore = getFreshnessScore(model.released);

      if (new Set(scores.map((score) => score.benchmark_id)).size < MIN_EVALUATED_BENCHMARKS) return null;

      const metaScore = benchmarkScore
        * (0.7 + 0.3 * coverageFactor)
        * getEvidenceFactor(scores.length);

      const measurements = scores
        .map((score) => normaliseDateTime(score.measured_at))
        .filter((date): date is string => date !== null)
        .sort((a, b) => Date.parse(a) - Date.parse(b));
      const datesComplete = measurements.length === scores.length;

      return {
        id: model.id,
        name: model.name,
        provider: model.provider_name,
        providerColour: model.provider_colour,
        status: model.status,
        metaScore: Number(metaScore.toFixed(1)),
        benchmarkScore: Number(benchmarkScore.toFixed(1)),
        qualityScore: null,
        freshnessScore,
        benchmarkCount: scores.length,
        availableBenchmarkCount: benchmarks.length,
        oldestMeasurementAt: datesComplete ? measurements[0] ?? null : null,
        latestMeasurementAt: datesComplete ? measurements.at(-1) ?? null : null,
        coverageRatio: Number(coverageRatio.toFixed(3)),
        bestFor: scores.length > 0 ? getBestForLabel(categoryScores) : 'Frontier tracking',
        inputPrice: model.input_price,
        outputPrice: model.output_price,
        tokenPriceCitation: model.token_price_citation ?? null,
        contextWindow: toNumber(model.context_window),
        speed: toNumber(model.speed),
        modelVerification: model.model_verification ?? null,
        valueScore: (() => {
          if (model.input_price == null || model.output_price == null) return 0;
          const blended = (toNumber(model.input_price) + 3 * toNumber(model.output_price)) / 4;
          return blended > 0 ? Math.round((benchmarkScore / blended) * 10) : 0;
        })(),
        released: model.released || null,
        openSource: Boolean(model.open_source),
        apiAvailable: Boolean(model.api_available),
        modality: toModalityList(model.modality),
      };
    })
    .filter((model): model is MetaLeaderboardEntry => Boolean(model))
    .sort((a, b) =>
      b.metaScore - a.metaScore ||
      b.benchmarkScore - a.benchmarkScore ||
      b.benchmarkCount - a.benchmarkCount ||
      a.name.localeCompare(b.name))
    .slice(0, limit);
}

function withheldMeasurementSortValue(measuredAt: string | null): number {
  if (!measuredAt) return Number.NEGATIVE_INFINITY;
  const timestamp = Date.parse(measuredAt);
  return Number.isFinite(timestamp) ? timestamp : Number.NEGATIVE_INFINITY;
}

function withheldCompositeReason(
  latestMeasurementAt: string | null,
  datesComplete: boolean,
  now: number,
): string {
  if (!datesComplete || !latestMeasurementAt) {
    return 'Withheld. Measurement dates are missing or incomplete.';
  }
  if (!isMeasurementInCompositeWindow(latestMeasurementAt, now)) {
    return `Withheld. Latest measurement is outside the ${COMPOSITE_MEASUREMENT_MAX_AGE_DAYS}-day window.`;
  }
  return `Withheld. Fewer than two distinct benchmarks from the last ${COMPOSITE_MEASUREMENT_MAX_AGE_DAYS} days.`;
}

export function getWithheldCompositeModels(): WithheldCompositeEntry[] {
  const rankedIds = new Set(getMetaLeaderboard(Infinity).map((entry) => entry.id));
  const models = getRankableModelsByCategory('llm');
  const now = Date.now();
  const weightedBenchmarkIds = new Set(
    getBenchmarks()
      .filter((benchmark) => toNumber(benchmark.weight) > 0)
      .map((benchmark) => benchmark.id),
  );
  const scoresByModel = new Map<string, BenchmarkScoreRow[]>();

  for (const score of getBenchmarkScores()) {
    if (score.model_category !== 'llm') continue;
    if (!weightedBenchmarkIds.has(score.benchmark_id)) continue;
    if (!scoresByModel.has(score.model_id)) scoresByModel.set(score.model_id, []);
    scoresByModel.get(score.model_id)?.push(score);
  }

  return models
    .flatMap((model): WithheldCompositeEntry[] => {
      if (rankedIds.has(model.id)) return [];

      const scores = scoresByModel.get(model.id) ?? [];
      const benchmarkCount = new Set(scores.map((score) => score.benchmark_id)).size;
      if (benchmarkCount < MIN_EVALUATED_BENCHMARKS) return [];

      const inWindowScores = scores.filter((score) => isMeasurementInCompositeWindow(score.measured_at, now));
      const inWindowBenchmarkCount = new Set(inWindowScores.map((score) => score.benchmark_id)).size;
      if (inWindowBenchmarkCount >= MIN_EVALUATED_BENCHMARKS) return [];

      const measurements = scores
        .map((score) => normaliseDateTime(score.measured_at))
        .filter((date): date is string => date !== null)
        .sort((a, b) => Date.parse(a) - Date.parse(b));
      const datesComplete = measurements.length === scores.length;
      const latestMeasurementAt = datesComplete ? measurements.at(-1) ?? null : null;
      const oldestMeasurementAt = datesComplete ? measurements[0] ?? null : null;

      return [{
        id: model.id,
        name: model.name,
        provider: model.provider_name,
        providerColour: model.provider_colour,
        latestMeasurementAt,
        oldestMeasurementAt,
        benchmarkCount,
        inWindowBenchmarkCount,
        withholdReason: withheldCompositeReason(latestMeasurementAt, datesComplete, now),
      }];
    })
    .sort((a, b) =>
      withheldMeasurementSortValue(b.latestMeasurementAt) - withheldMeasurementSortValue(a.latestMeasurementAt)
      || a.name.localeCompare(b.name));
}

export function getFrontierNow(limit = 10): FrontierNowEntry[] {
  const models = getRankableModelsByCategory('llm');
  const benchmarkScores = getBenchmarkScores().filter((row) => row.model_category === 'llm');
  const scoreCounts = new Map<string, number>();

  for (const row of benchmarkScores) {
    scoreCounts.set(row.model_id, (scoreCounts.get(row.model_id) ?? 0) + 1);
  }

  const priorityOrder = new Map<string, number>(FRONTIER_NOW_PRIORITY_IDS.map((id, index) => [id, index]));

  return models
    .filter((model) => (
      priorityOrder.has(model.id)
      || (model.released ? Date.parse(model.released) >= Date.now() - (1000 * 60 * 60 * 24 * 180) : false)
      || (scoreCounts.get(model.id) ?? 0) > 0
    ))
    .map((model): FrontierNowEntry => {
      const benchmarkCount = scoreCounts.get(model.id) ?? 0;
      return {
        id: model.id,
        name: model.name,
        provider: model.provider_name,
        providerColour: model.provider_colour,
        status: model.status,
        released: model.released || null,
        inputPrice: model.input_price,
        outputPrice: model.output_price,
        tokenPriceCitation: model.token_price_citation ?? null,
        contextWindow: toNumber(model.context_window),
        speed: toNumber(model.speed),
        qualityScore: null,
        benchmarkCount,
        coverageRatio: benchmarkCount > 0 ? Number((benchmarkCount / 11).toFixed(3)) : 0,
        openSource: Boolean(model.open_source),
        apiAvailable: Boolean(model.api_available),
        modality: toModalityList(model.modality),
        ...getFrontierEvidence(benchmarkCount),
      };
    })
    .sort((a, b) => {
      const priorityDelta = (priorityOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (priorityOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER);
      if (priorityDelta !== 0) return priorityDelta;

      const releaseDelta = Date.parse(b.released ?? '') - Date.parse(a.released ?? '');
      if (Number.isFinite(releaseDelta) && releaseDelta !== 0) return releaseDelta;

      return b.benchmarkCount - a.benchmarkCount || a.name.localeCompare(b.name);
    })
    .slice(0, limit);
}

export function getAgiOverview(): AgiOverview {
  const models = getLLMModelsFromDB().filter((model) => Boolean(model.released));
  const benchmarks = getBenchmarks().filter((benchmark) => AGI_BENCHMARK_WEIGHTS[benchmark.id]);
  const benchmarkScores = getBenchmarkScores().filter((row) => AGI_BENCHMARK_WEIGHTS[row.benchmark_id]);
  const benchmarkMap = new Map(benchmarks.map((benchmark) => [benchmark.id, benchmark]));
  const scoreMap = new Map<string, BenchmarkScoreRow[]>();

  for (const row of benchmarkScores) {
    if (!scoreMap.has(row.model_id)) scoreMap.set(row.model_id, []);
    scoreMap.get(row.model_id)?.push(row);
  }

  const ranked = models
    .map((model) => {
      const rows = scoreMap.get(model.id) ?? [];
      let total = 0;
      let weight = 0;

      for (const row of rows) {
        const benchmark = benchmarkMap.get(row.benchmark_id);
        if (!benchmark) continue;
        const benchmarkWeight = AGI_BENCHMARK_WEIGHTS[row.benchmark_id];
        total += normaliseBenchmarkScore(row, benchmark) * benchmarkWeight;
        weight += benchmarkWeight;
      }

      const score = weight > 0 ? total / weight : null;
      return {
        modelId: model.id,
        modelName: model.name,
        released: model.released as string,
        score,
        benchmarkCount: rows.length,
      };
    })
    .filter((entry): entry is { modelId: string; modelName: string; released: string; score: number; benchmarkCount: number } => entry.score !== null)
    .sort((a, b) => a.released.localeCompare(b.released));

  const eligible = ranked.filter((entry) => entry.benchmarkCount >= 2);
  const frontierPoints: AgiFrontierPoint[] = [];
  let frontierScore = -1;

  for (const entry of eligible) {
    if (entry.score <= frontierScore) continue;
    frontierScore = entry.score;
    frontierPoints.push({
      label: new Date(entry.released).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }),
      modelId: entry.modelId,
      modelName: entry.modelName,
      released: entry.released,
      score: Number(entry.score.toFixed(1)),
      benchmarkCount: entry.benchmarkCount,
    });
  }

  const currentLeader = frontierPoints.at(-1) ?? null;
  const latestFrontierDate = currentLeader ? new Date(currentLeader.released) : null;
  let twelveMonthGain = 0;

  if (currentLeader && latestFrontierDate && frontierPoints.length > 1) {
    const cutoff = new Date(latestFrontierDate);
    cutoff.setFullYear(cutoff.getFullYear() - 1);

    const baseline = [...frontierPoints]
      .reverse()
      .find((point) => new Date(point.released) <= cutoff) ?? frontierPoints[0];

    twelveMonthGain = Number((currentLeader.score - baseline.score).toFixed(1));
  }

  let strongestBenchmark: { name: string; score: number } | null = null;
  if (currentLeader) {
    const leaderRows = scoreMap.get(currentLeader.modelId) ?? [];
    strongestBenchmark = leaderRows.reduce<{ name: string; score: number } | null>((best, row) => {
      const benchmark = benchmarkMap.get(row.benchmark_id);
      if (!benchmark) return best;
      const normalized = normaliseBenchmarkScore(row, benchmark);
      if (!best || normalized > best.score) {
        return {
          name: benchmark.name,
          score: Number(normalized.toFixed(1)),
        };
      }
      return best;
    }, null);
  }

  const benchmarkUpdatedAt = benchmarkFreshness(benchmarkScores, []).measuredAt;

  return {
    frontierPoints,
    currentLeader,
    twelveMonthGain,
    strongestBenchmark,
    updatedAt: benchmarkUpdatedAt,
  };
}

export function hasCurrentCompositeMeasurements(
  entry: Pick<MetaLeaderboardEntry, 'oldestMeasurementAt' | 'latestMeasurementAt'>,
  now = Date.now(),
): boolean {
  const oldest = Date.parse(entry.oldestMeasurementAt ?? '');
  const latest = Date.parse(entry.latestMeasurementAt ?? '');
  return isMeasurementInCompositeWindow(entry.oldestMeasurementAt, now)
    && isMeasurementInCompositeWindow(entry.latestMeasurementAt, now);
}

export function getDataPulse(basePath = '/', { currentCompositesOnly = false } = {}): DataPulseEntry[] {
  const digest = getLatestDigest();
  const jobsOverview = getAIJobsOverview();
  const benchmarkRefresh = benchmarkFreshness(getBenchmarkScores(), readCacheArray<CacheScrapeLog>('scrape_log'));
  const compositeDate = currentCompositesOnly
    ? getMetaLeaderboard(Infinity)
      .filter((entry) => hasCurrentCompositeMeasurements(entry))
      .map((entry) => entry.latestMeasurementAt!)
      .sort().at(-1) ?? null
    : benchmarkRefresh.measuredAt;
  const speedDate = benchmarkFreshness(
    getRecentSpeedProbes().map((probe) => ({ measured_at: probe.measuredAt })),
    [],
  ).measuredAt;

  return [
    ...(!currentCompositesOnly || compositeDate ? [{
      id: 'meta',
      label: 'Evaluated composite',
      note: currentCompositesOnly
        ? `Latest measurement among composites whose evidence falls inside the ${COMPOSITE_MEASUREMENT_MAX_AGE_DAYS}-day window.`
        : 'Latest measurement among exact evidence-backed rows; collection and recomputation do not refresh measurement dates.',
      updatedAt: compositeDate,
      attemptedAt: benchmarkRefresh.attemptedAt,
      sourceVerifiedAt: benchmarkRefresh.sourceVerifiedAt,
      href: `${basePath}leaderboard/`,
    }] : []),
    {
      id: 'pricing',
      label: 'Pricing & value',
      note: 'Official provider pricing and routed API cost references.',
      // The curated catalogue step fetches nothing, so its run time is not a price check (hub #2121).
      updatedAt: normaliseDateTime(getLastScrapeTime('pricing:openrouter')),
      href: `${basePath}compare/llm/`,
    },
    {
      id: 'speed',
      label: 'Speed measurements',
      note: 'Latency and tokens-per-second snapshots for tracked models.',
      updatedAt: speedDate,
      href: `${basePath}speed/`,
    },
    {
      id: 'jobs',
      label: 'Jobs market',
      note: `${jobsOverview.total_open_roles.toLocaleString('en-GB')} live roles across tracked company boards.`,
      // A date-only snapshot stays date-only: padding it to 12:00 UTC put a future time on the page before noon.
      updatedAt: jobsOverview.latest_snapshot_date?.trim() || null,
      href: `${basePath}jobs/`,
    },
    {
      id: 'digest',
      label: 'Daily digest',
      note: digest
        ? `${digest.storyCount ?? digest.entries.length} stories from ${digest.sourceCount ?? 'tracked'} sources in the latest brief.`
        : 'Waiting for the latest digest publish.',
      updatedAt: digest?.entries[0]?.publishedDate ?? null,
      href: `${basePath}news/`,
    },
  ];
}

function latestScrapeActivities(basePath: string): ActivityEntry[] {
  const logs = readCacheArray<CacheScrapeLog>('scrape_log')
    .filter((entry) => entry.status === 'success' || entry.status === 'computed'
      || (entry.scraper.startsWith('benchmarks:') && ['live', 'fallback'].includes(entry.status)))
    .sort((a, b) => Date.parse(normaliseDateTime(b.finished_at) ?? '') - Date.parse(normaliseDateTime(a.finished_at) ?? ''));

  const latestByScraper = new Map<string, CacheScrapeLog>();
  for (const log of logs) {
    if (!latestByScraper.has(log.scraper)) latestByScraper.set(log.scraper, log);
  }

  const entries = Array.from(latestByScraper.values())
    .map((entry) => {
      const config = SCRAPER_ACTIVITY_LABELS[entry.scraper];
      if (!config) return null;

      return {
        id: `scrape-${entry.scraper}`,
        date: normaliseDateTime(entry.finished_at) ?? normaliseDateTime(entry.started_at) ?? new Date(0).toISOString(),
        category: 'data' as const,
        title: config.title,
        detail: config.detail,
        internal: config.internal,
        href: `${basePath}${config.href.replace(/^\//, '')}`,
      };
    });

  return entries.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
}

function recentModelActivities(basePath: string): ActivityEntry[] {
  const recentModels = getRecentModels(8) as RecentModel[];
  return recentModels.map((model) => ({
    id: `model-${model.id}`,
    date: normaliseDateTime(model.released) ?? new Date(0).toISOString(),
    category: 'models' as const,
    title: `${model.name} released`,
    detail: `Model from ${model.provider}. View its catalogue entry.`,
    href: `${basePath}models/${model.id}/`,
  }));
}

function digestActivities(basePath: string): ActivityEntry[] {
  const digest = getLatestDigest();
  if (!digest) return [];

  const summaryEntry: ActivityEntry = {
    id: `digest-${digest.digestDate}`,
    date: normaliseDateTime(digest.entries[0]?.publishedDate ?? digest.digestDate) ?? new Date(0).toISOString(),
    category: 'digest',
    title: `Published the ${digest.digestDate} daily digest`,
    detail: `${digest.storyCount ?? digest.entries.length} stories captured from ${digest.sourceCount ?? 'tracked'} sources.`,
    href: `${basePath}news/`,
  };

  const storyEntries = digest.entries.slice(0, 3).map((entry) => ({
    id: `digest-story-${entry.id}`,
    date: normaliseDateTime(entry.publishedDate ?? digest.digestDate) ?? new Date(0).toISOString(),
    category: 'digest' as const,
    title: entry.title,
    detail: `${entry.source} featured in the latest daily brief.`,
    href: entry.url,
  }));

  return [summaryEntry, ...storyEntries];
}

function jobsActivities(basePath: string, jobsOverview: JobsOverview): ActivityEntry[] {
  if (!jobsOverview.latest_snapshot_date) return [];

  return [
    {
      id: `jobs-${jobsOverview.latest_snapshot_date}`,
      // Snapshots store a day only. Count from the start of that day so the ticker never shows a future time before noon.
      date: /^\d{4}-\d{2}-\d{2}$/.test(jobsOverview.latest_snapshot_date.trim())
        ? `${jobsOverview.latest_snapshot_date.trim()}T00:00:00Z`
        : normaliseDateTime(jobsOverview.latest_snapshot_date) ?? new Date(0).toISOString(),
      category: 'jobs',
      title: 'Jobs market snapshot refreshed',
      detail: `${jobsOverview.total_open_roles.toLocaleString('en-GB')} open roles across ${jobsOverview.tracked_companies} tracked companies.`,
      href: `${basePath}jobs/`,
    },
  ];
}

function blogActivities(basePath: string): ActivityEntry[] {
  return blogPosts.slice(0, 3).map((post) => ({
    id: `blog-${post.slug}`,
    date: normaliseDateTime(post.date) ?? new Date(0).toISOString(),
    category: 'blog' as const,
    typeLabel: post.type,
    title: post.title,
    detail: `${post.type} · ${post.readTime} read.`,
    href: blogPostHref(basePath, post.slug),
  }));
}

export function getNewestBlogActivity(basePath = '/'): ActivityEntry | null {
  return blogActivities(basePath)[0] ?? null;
}

function reportActivities(basePath: string): ActivityEntry[] {
  const reports = readCacheArray<CacheReport>('reports').slice(0, 2);
  const events = readCacheArray<CacheEvent>('events').slice(0, 2);

  const reportEntries = reports.map((report) => ({
    id: `report-${report.id}`,
    date: normaliseDateTime(report.updated_at) ?? new Date(0).toISOString(),
    category: 'data' as const,
    title: `${report.name} is tracked in the reports index`,
    detail: `${report.publisher} is now part of the recurring reports watchlist.`,
    href: `${basePath}reports/`,
  }));

  const eventEntries = events.map((event) => ({
    id: `event-${event.id}`,
    date: normaliseDateTime(event.updated_at ?? event.date_start) ?? new Date(0).toISOString(),
    category: 'data' as const,
    title: `${event.name} appears in the events watchlist`,
    detail: `Tracked as a ${event.category} signal date in the hub calendar.`,
    href: `${basePath}events/`,
  }));

  return [...reportEntries, ...eventEntries];
}

export function getLatestActivities(limit = 18, basePath = '/'): ActivityEntry[] {
  const jobsOverview = getAIJobsOverview();
  const entries = [
    ...SITE_RELEASES.map((entry) => ({
      ...entry,
      href: entry.href ? `${basePath}${entry.href.replace(/^\//, '')}` : null,
    })),
    ...recentModelActivities(basePath),
    ...latestScrapeActivities(basePath),
    ...digestActivities(basePath),
    ...jobsActivities(basePath, jobsOverview),
    ...blogActivities(basePath),
    ...reportActivities(basePath),
  ];

  return entries
    .filter((entry) => !entry.internal)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || a.title.localeCompare(b.title))
    .slice(0, limit);
}
