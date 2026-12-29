export const DEFAULT_WORKLOAD = { input: 200, output: 50 }; // million tokens per month
export type Workload = typeof DEFAULT_WORKLOAD;
export type FrontierMode = 'cost' | 'speed';
export type WeightFilter = 'all' | 'open' | 'proprietary';

export interface FrontierModel {
  id: string;
  name: string;
  provider: string;
  colour: string;
  open: boolean;
  composite: number | null;
  price: { input: number; output: number; date: string; url: string; variant?: string } | null;
  speed: { value: number; date: string; source: string; endpoint: string | null; ttftMs: number } | null;
  scores: Record<string, { value: number; date: string; url: string }>;
}

export interface FrontierPoint {
  model: FrontierModel;
  x: number;
  y: number;
}

export const usd = (value: number) => new Intl.NumberFormat('en-GB', {
  style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 6,
}).format(value);

export const formatDate = (date: string) => new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
}).format(new Date(date));

export function monthlyCost(price: NonNullable<FrontierModel['price']>, workload: Workload) {
  return price.input * workload.input + price.output * workload.output;
}

export function getPoints(models: FrontierModel[], mode: FrontierMode, workload: Workload, weights: WeightFilter) {
  const tokens = workload.input + workload.output;
  return models.flatMap((model): FrontierPoint[] => {
    if (model.composite === null || (weights !== 'all' && model.open !== (weights === 'open'))) return [];
    const x = mode === 'speed' ? model.speed?.value
      : model.price && tokens > 0 ? monthlyCost(model.price, workload) / tokens : null;
    return x != null && x >= 0 ? [{ model, x, y: model.composite }] : [];
  });
}

/** A point is dominated if another model improves either metric without worsening the other. */
export function getLeaders(points: FrontierPoint[], mode: FrontierMode) {
  const value = (point: FrontierPoint) => mode === 'cost' ? -point.x : point.x;
  return points.filter((point) => !points.some((other) =>
    value(other) >= value(point) && other.y >= point.y &&
    (value(other) > value(point) || other.y > point.y)
  )).sort((a, b) => a.x - b.x || a.y - b.y || a.model.name.localeCompare(b.model.name));
}

export function plotScales(points: FrontierPoint[], mode: FrontierMode, width: number, height: number) {
  const left = 46, right = width - 24, top = 25, bottom = height - 46;
  const values = points.map((point) => point.x);
  const scores = points.map((point) => point.y);
  const step = Math.max(1, Math.ceil((Math.max(...scores) - Math.min(...scores) + 4) / 5));
  const low = Math.max(0, Math.floor((Math.min(...scores) - 1) / step) * step);
  const high = Math.min(100, Math.ceil((Math.max(...scores) + 1) / step) * step);
  const yTicks = Array.from({ length: Math.floor((high - low) / step) + 1 }, (_, i) => low + i * step);
  const positive = values.filter((value) => value > 0);
  const logMin = positive.length ? Math.floor(Math.log10(Math.min(...positive))) : 0;
  const logMax = positive.length ? Math.max(logMin + 1, Math.ceil(Math.log10(Math.max(...positive)))) : 1;
  const hasZero = mode === 'cost' && values.includes(0);
  const logLeft = left + (hasZero ? 44 : 0);
  const logTickStride = Math.max(1, Math.ceil((logMax - logMin) / 4));
  const decades = Array.from({ length: Math.floor((logMax - logMin) / logTickStride) + 1 },
    (_, i) => 10 ** (logMin + i * logTickStride));
  if (decades.at(-1) !== 10 ** logMax) decades.push(10 ** logMax);
  if (decades.length === 2 && logMax - logMin === 1 && !hasZero) {
    decades.splice(1, 0, 2 * (10 ** logMin), 5 * (10 ** logMin));
  }
  const speedMax = Math.max(10, Math.ceil(Math.max(...values) / 50) * 50);
  const xTicks = mode === 'cost' ? [...(hasZero ? [0] : []), ...(positive.length ? decades : [])]
    : [0, .25, .5, .75, 1].map((fraction) => fraction * speedMax);
  return {
    left, right, top, bottom, yTicks, xTicks,
    x: (value: number) => mode === 'speed' ? left + (value / speedMax) * (right - left)
      : value === 0 ? left : logLeft + (Math.log10(value) - logMin) / (logMax - logMin) * (right - logLeft),
    y: (value: number) => bottom - (value - low) / (high - low) * (bottom - top),
  };
}
