/**
 * What the stored numbers mean for each model category. The catalogue keeps
 * one price column and two size columns for every model, but only language
 * models are billed and sized in tokens (see the category notes in
 * scripts/seed-db.ts). Pages must label each figure with its real unit.
 */
export interface ModelUnits {
  /** True when input and output are billed separately, per token. */
  tokenPriced: boolean;
  priceLabel: string;
  priceUnit: string;
  /** Short column-heading form of the price unit. */
  priceUnitShort: string;
  contextLabel: string;
  contextUnit: string;
  maxOutputLabel: string;
  maxOutputUnit: string;
  speedUnit: string;
}

const TOKENS: ModelUnits = {
  tokenPriced: true,
  priceLabel: 'Input Price',
  priceUnit: 'per 1M tokens',
  priceUnitShort: '$/1M tokens',
  contextLabel: 'Context Window',
  contextUnit: 'tokens',
  maxOutputLabel: 'Max Output',
  maxOutputUnit: 'tokens',
  speedUnit: 'tok/s',
};

const BY_CATEGORY: Record<string, ModelUnits> = {
  llm: TOKENS,
  embedding: TOKENS,
  image: {
    tokenPriced: false,
    priceLabel: 'Price',
    priceUnit: 'per image',
    priceUnitShort: '$/image',
    contextLabel: 'Max Prompt Length',
    contextUnit: 'characters',
    maxOutputLabel: 'Max Resolution',
    maxOutputUnit: 'pixels (longest side)',
    speedUnit: 'seconds per image',
  },
  video: {
    tokenPriced: false,
    priceLabel: 'Price',
    priceUnit: 'per second of video',
    priceUnitShort: '$/second',
    contextLabel: 'Max Prompt Length',
    contextUnit: 'characters',
    maxOutputLabel: 'Max Clip Length',
    maxOutputUnit: 'seconds',
    speedUnit: 'seconds to generate',
  },
  speech: {
    tokenPriced: false,
    priceLabel: 'Price',
    priceUnit: 'per minute of audio',
    priceUnitShort: '$/minute',
    contextLabel: 'Max Input Length',
    contextUnit: 'seconds of audio',
    maxOutputLabel: 'Max Output Length',
    maxOutputUnit: 'seconds',
    speedUnit: 'x real time',
  },
  voice: {
    tokenPriced: false,
    priceLabel: 'Price',
    priceUnit: 'per 1M characters',
    priceUnitShort: '$/1M characters',
    contextLabel: 'Max Input Length',
    contextUnit: 'characters',
    maxOutputLabel: 'Max Output Length',
    maxOutputUnit: 'seconds',
    speedUnit: 'x real time',
  },
  sound: {
    tokenPriced: false,
    priceLabel: 'Price',
    priceUnit: 'per song or per minute (see the vendor page)',
    priceUnitShort: '$/song or minute',
    contextLabel: 'Max Prompt Length',
    contextUnit: 'characters',
    maxOutputLabel: 'Max Output Length',
    maxOutputUnit: 'seconds',
    speedUnit: 'seconds to generate',
  },
};

const UNKNOWN: ModelUnits = {
  tokenPriced: false,
  priceLabel: 'Price',
  priceUnit: 'unit not recorded (see the vendor page)',
  priceUnitShort: '$ (unit not recorded)',
  contextLabel: 'Input Limit',
  contextUnit: 'unit not recorded',
  maxOutputLabel: 'Output Limit',
  maxOutputUnit: 'unit not recorded',
  speedUnit: '',
};

export function modelUnits(category: string | null | undefined, modality?: string | null): ModelUnits {
  const units = BY_CATEGORY[(category ?? '').toLowerCase()] ?? UNKNOWN;
  // Voice cloning is stored per minute generated, not per character.
  if ((category ?? '').toLowerCase() === 'voice' && /clon/i.test(modality ?? '')) {
    return { ...units, priceUnit: 'per minute generated', priceUnitShort: '$/minute' };
  }
  return units;
}

/** A yes/no field with no evidence is unknown, not "No". */
export function formatFlag(value: boolean | number | null | undefined, state?: string): 'Yes' | 'No' | 'Unverified' {
  if (value == null || state === 'unverified') return 'Unverified';
  return value ? 'Yes' : 'No';
}

/** Plain number with thousands separators for sizes that are not token counts. */
export function formatPlainSize(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n)) || Number(n) <= 0) return 'Unverified';
  return Number(n).toLocaleString('en-GB');
}
