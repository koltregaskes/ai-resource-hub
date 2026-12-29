// Provenance-tracked official list prices.
//
// The data is bundled with module-relative JSON imports, so the page never
// depends on the working directory. validateModelPrices() runs at import
// time and throws on missing or invalid data, which fails the build instead
// of publishing an empty or unsafe price list. scripts/check-model-prices.py
// applies the same rules (data/model-price-rules.json) before every build.
import rawData from '../../data/model-prices.json';
import rawRules from '../../data/model-price-rules.json';

export type PriceStatus = 'verified' | 'unverified';

export interface Allowance {
  amount: number | null;
  unit: string;
  period: string;
  status: PriceStatus;
}

export interface ModelPriceRow {
  id: string;
  provider: string;
  product: string;
  model_id: string;
  category?: string;
  unit: string;
  variant: string;
  effective_from: string | null;
  effective_to: string | null;
  prices: Record<string, number | null>;
  rate_status: Record<string, PriceStatus>;
  allowance?: Allowance;
  unresolved_observations?: string[];
  source_review?: {
    observed_at: string;
    prices: Record<string, number>;
    allowance_amount?: number;
  };
  currency: string;
  source_url: string;
  checked_at: string;
  status: PriceStatus;
  notes: string;
}

export interface UnitRule {
  label: string;
  currency: string;
  price_keys: string[];
  allowance?: boolean;
}

export interface ModelPriceRules {
  data_schema: string;
  review_field: string;
  statuses: PriceStatus[];
  units: Record<string, UnitRule>;
  /** Allowance units each provider may use, so a Suno plan cannot carry Midjourney GPU minutes. */
  allowance_units: Record<string, string[]>;
  allowance_periods: string[];
  source_hosts: Record<string, string[]>;
}

export interface ModelPriceSnapshot {
  schema: string;
  generated_at: string;
  stale_after_days: number;
  policy: string;
  rows: ModelPriceRow[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

const MAX_DECIMALS = 20;

/**
 * Decimal places needed to show a number without losing significant digits,
 * including exponent forms: 0.113 -> 3, 1e-7 -> 7, 1.25e-7 -> 9, 8 -> 0.
 */
export function decimalPlaces(value: number): number {
  const [mantissa, exponentText] = String(value).toLowerCase().split('e');
  const fraction = mantissa.includes('.') ? mantissa.split('.')[1].length : 0;
  const exponent = exponentText ? Number(exponentText) : 0;
  return Math.max(0, fraction - exponent);
}

function isPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && decimalPlaces(value) <= MAX_DECIMALS;
}

/** Returns the URL only if it is https on a host approved for this provider. */
export function safeSourceUrl(url: unknown, provider: string, rules: ModelPriceRules = getModelPriceRules()): string | null {
  if (typeof url !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null;
  return (rules.source_hosts[provider] ?? []).includes(parsed.hostname) ? parsed.href : null;
}

export function validateModelPrices(data: unknown, rules: ModelPriceRules): ModelPriceSnapshot {
  const errors: string[] = [];
  const snapshot = data as ModelPriceSnapshot;
  if (!snapshot || typeof snapshot !== 'object' || snapshot.schema !== rules.data_schema) {
    throw new Error(`[model-prices] data/model-prices.json must have schema ${rules.data_schema}`);
  }
  if (!Array.isArray(snapshot.rows) || snapshot.rows.length === 0) {
    throw new Error('[model-prices] data/model-prices.json has no rows');
  }
  if (!Number.isInteger(snapshot.stale_after_days) || snapshot.stale_after_days < 1) errors.push('stale_after_days must be a positive integer');

  const seen = new Set<string>();
  for (const row of snapshot.rows) {
    const label = row?.id ?? '(row without id)';
    for (const field of ['id', 'provider', 'product', 'model_id', 'unit', 'variant', 'currency', 'source_url', 'checked_at', 'status'] as const) {
      if (typeof row?.[field] !== 'string' || !row[field].trim()) errors.push(`${label}: missing ${field}`);
    }
    if (seen.has(row.id)) errors.push(`${label}: duplicate id`);
    seen.add(row.id);
    const unit = rules.units[row.unit];
    if (!unit) {
      errors.push(`${label}: unknown unit ${row.unit}`);
      continue;
    }
    if (row.currency !== unit.currency) errors.push(`${label}: currency must be ${unit.currency}`);
    const priceKeys = Object.keys(row.prices ?? {});
    if (priceKeys.length === 0) errors.push(`${label}: no prices`);
    const flags: boolean[] = [];
    for (const key of priceKeys) {
      const value = row.prices[key];
      const state = row.rate_status?.[key];
      if (!unit.price_keys.includes(key)) errors.push(`${label}: price key ${key} not valid for ${row.unit}`);
      if (value !== null && !isPrice(value)) errors.push(`${label}: price ${key} must be a finite non-negative number or null`);
      if (state === 'verified' && value === null) errors.push(`${label}: verified rate ${key} has no value`);
      if (state === 'unverified' && value !== null) errors.push(`${label}: unverified rate ${key} must be empty`);
      if (state !== 'verified' && state !== 'unverified') errors.push(`${label}: rate_status ${key} missing`);
      flags.push(state === 'verified');
    }
    if (Object.keys(row.rate_status ?? {}).length !== priceKeys.length) errors.push(`${label}: rate_status does not match prices`);
    if (row.allowance) {
      const a = row.allowance;
      if (!unit.allowance) errors.push(`${label}: unit ${row.unit} does not take an allowance`);
      if (!(rules.allowance_units[row.provider] ?? []).includes(a.unit)) {
        errors.push(`${label}: allowance unit ${a.unit} is not valid for ${row.provider}`);
      }
      if (!rules.allowance_periods.includes(a.period)) errors.push(`${label}: unknown allowance period ${a.period}`);
      if (a.amount !== null && !isPrice(a.amount)) errors.push(`${label}: allowance amount invalid`);
      if ((a.status === 'verified') !== (a.amount !== null)) errors.push(`${label}: allowance amount must be set if and only if verified`);
      flags.push(a.status === 'verified');
    }
    if (rules.review_field in row) {
      const review = row.source_review;
      const observed = review?.prices;
      if (!review || !isIsoDate(review.observed_at) || review.observed_at > todayUtcIso()
          || !observed || Object.keys(observed).length !== priceKeys.length
          || !priceKeys.every((key) => isPrice(observed[key]))
          || (row.allowance ? !isPrice(review.allowance_amount) : 'allowance_amount' in review)
          || Object.keys(review).length !== (row.allowance ? 3 : 2)) {
        errors.push(`${label}: invalid source review observation`);
      } else if (priceKeys.every((key) => observed[key] === row.prices[key])
                 && review.allowance_amount === row.allowance?.amount) {
        errors.push(`${label}: source review must differ from the published prices or allowance`);
      }
    }
    const expected: PriceStatus = flags.length > 0 && flags.every(Boolean) ? 'verified' : 'unverified';
    if (row.status !== expected) errors.push(`${label}: status must be ${expected}`);
    if (!safeSourceUrl(row.source_url, row.provider, rules)) errors.push(`${label}: source_url is not https on an approved host`);
    if (!isIsoDate(row.checked_at)) errors.push(`${label}: checked_at is not an ISO date`);
    for (const field of ['effective_from', 'effective_to'] as const) {
      if (row[field] !== null && row[field] !== undefined && !isIsoDate(row[field])) errors.push(`${label}: ${field} is not an ISO date`);
    }
  }
  if (errors.length > 0) {
    throw new Error(`[model-prices] invalid data/model-prices.json:\n${errors.join('\n')}`);
  }
  return snapshot;
}

const RULES = rawRules as unknown as ModelPriceRules;
const SNAPSHOT = validateModelPrices(rawData, RULES);

export function getModelPriceRules(): ModelPriceRules {
  return RULES;
}

export function getModelPrices(): ModelPriceSnapshot {
  return SNAPSHOT;
}

/** Whole calendar days (UTC) between two ISO dates, the same rule the checker uses. */
export function calendarDaysBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000);
}

export function todayUtcIso(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function isStale(row: ModelPriceRow, staleAfterDays: number, todayIso = todayUtcIso()): boolean {
  return calendarDaysBetween(row.checked_at, todayIso) > staleAfterDays;
}

/** 'current', 'scheduled' (starts later) or 'ended', by ISO date comparison. */
export function rateWindow(row: ModelPriceRow, todayIso = todayUtcIso()): 'current' | 'scheduled' | 'ended' {
  if (row.effective_from && todayIso < row.effective_from) return 'scheduled';
  if (row.effective_to && todayIso > row.effective_to) return 'ended';
  return 'current';
}

export interface TokenPriceCitation {
  sourceUrl: string;
  checkedAt: string;
  tier: string;
  stale: boolean;
}

const tokenPriceKey = (provider: string, id: string) =>
  `${provider.toLowerCase()}:${id.toLowerCase().replace(/\./g, '-')}`;

const BASE_TOKEN_TIER = /^(?:standard|paid tier|short context|prompts (?:up to|under) [\d,k]+ tokens)$/i;

/** Select the current standard or lower-context rate from the official list. */
export function getOfficialTokenPrice(
  id: string,
  providerId: string,
  today = todayUtcIso(),
  snapshot = SNAPSHOT,
) {
  const key = tokenPriceKey(providerId, id);
  const row = snapshot.rows.filter(row =>
    tokenPriceKey(row.provider, row.model_id) === key
    && row.category === 'text' && row.unit === 'usd_per_1m_tokens' && row.currency === 'USD'
    && row.status === 'verified' && row.checked_at <= today && rateWindow(row, today) === 'current'
    && BASE_TOKEN_TIER.test(row.variant)
    && row.rate_status.input === 'verified' && typeof row.prices.input === 'number'
    && row.rate_status.output === 'verified' && typeof row.prices.output === 'number'
    && safeSourceUrl(row.source_url, row.provider),
  ).sort((a, b) =>
    (b.effective_from ?? '').localeCompare(a.effective_from ?? '')
    || b.checked_at.localeCompare(a.checked_at)
    || a.id.localeCompare(b.id),
  )[0];
  if (!row) return null;

  const citation: TokenPriceCitation = {
    sourceUrl: new URL(row.source_url).href,
    checkedAt: row.checked_at,
    tier: row.variant,
    stale: isStale(row, snapshot.stale_after_days, today),
  };
  return {
    citation,
    input: row.prices.input!,
    output: row.prices.output!,
    cachedInput: row.rate_status.cached_input === 'verified' ? row.prices.cached_input ?? null : null,
  };
}
