import { isDiscoveryOnlyModel, type ModelVerification } from '../../src/data/model-verification';
import { getCatalogModelsById, getModelLifecycleOverride } from '../model-catalog';
import { getModelFieldReview, MODEL_PAGE_REVIEWS } from './model-field-reviews';
import { getOfficialTokenPrice, type TokenPriceCitation } from '../../src/data/model-prices';

const catalog = getCatalogModelsById();
const fieldNames = {
  released: 'released', contextWindow: 'context_window', maxOutput: 'max_output',
  openSource: 'open_source', modality: 'modality', apiAvailable: 'api_available',
  status: 'status', category: 'category', inputPrice: 'input_price',
  outputPrice: 'output_price', cachedInputPrice: 'cached_input_price',
} as const;

type FieldState = 'verified' | 'unverified';

/** A vendor retirement, with the vendor page and the date it was read. */
export type ModelRetirement = { retiredOn: string | null; routedTo?: string; routedOn?: string; sourceUrl: string; checkedAt: string | null; notes: string };

// Raw caches remain evidence for remediation. Apply this at public boundaries,
// before deriving prose, flags, comparisons or machine-readable exports.
export function applyModelFieldEvidence<T extends {
  id: string;
  provider_id?: string | null;
  notes?: string | null;
  model_verification?: ModelVerification;
}>(model: T): T & { field_states: Record<string, FieldState>; token_price_citation: TokenPriceCitation | null; retirement: ModelRetirement | null } {
  const result = { ...model, field_states: {} as Record<string, FieldState>, token_price_citation: null as TokenPriceCitation | null, retirement: null as ModelRetirement | null };
  const values = result as Record<string, unknown>;
  const review = getModelFieldReview(model.id);
  const entry = catalog.get(model.id);
  const identityOnly = !entry && Boolean(model.model_verification);
  for (const [field, column] of Object.entries(fieldNames)) {
    const evidence = review?.fields[field];
    if (!entry && !review && (isDiscoveryOnlyModel(model)
      || (identityOnly && !['released', 'status', 'category'].includes(field)))) {
      values[column] = null;
      result.field_states[column] = 'unverified';
      continue;
    }
    if (review) {
      const verified = evidence?.verification === 'verified';
      values[column] = verified ? evidence.value : null;
      result.field_states[column] = verified ? 'verified' : 'unverified';
    } else if (entry && ['contextWindow', 'maxOutput'].includes(field)) {
      values[column] = entry[field as 'contextWindow' | 'maxOutput'] ?? null;
      result.field_states[column] = values[column] === null ? 'unverified' : 'verified';
    }
  }
  // Catalogue identity does not verify cached discovery prices.
  // Hub #2121: a catalogue price's displayed freshness is its dated source
  // check, never the refresh run that copied it (null when none is recorded).
  if (entry?.officialPricing) values.pricing_updated = entry.officialPricing.checkedAt ?? null;
  if (entry?.officialPricing && !review) {
    values.pricing_source = entry.officialPricing.source;
    values.input_price = entry.officialPricing.inputPrice;
    values.output_price = entry.officialPricing.outputPrice;
    result.field_states.input_price = 'verified';
    result.field_states.output_price = 'verified';
  }
  if (((entry || review) && !entry?.officialPricing) || entry?.pricingConditions || (identityOnly || (!entry && isDiscoveryOnlyModel(model)))) {
    for (const column of ['input_price', 'output_price', 'cached_input_price']) {
      values[column] = null;
      result.field_states[column] = 'unverified';
    }
    values.pricing_source = null;
    values.pricing_updated = null;
  }
  // Preserve scoped catalogue reviews. The official list supplies scalar
  // rates for exact, publicly verified identities with no scoped review.
  const price = !review && !entry?.pricingConditions && !isDiscoveryOnlyModel(model) && model.provider_id
    ? getOfficialTokenPrice(model.id, model.provider_id)
    : null;
  if (price) {
    const conditions = MODEL_PAGE_REVIEWS.find(row => row.id === model.id)?.fields.pricingConditions;
    // The list labels GPT-6.2 as standard. Its field review documents the long-context surcharge.
    if (price.citation.tier === 'standard' && /long.context|above that threshold/i.test(String(conditions?.value ?? ''))) {
      price.citation.tier = 'short context';
    }
    result.token_price_citation = price.citation;
    values.input_price = price.input;
    values.output_price = price.output;
    values.cached_input_price = price.cachedInput;
    values.pricing_source = price.citation.sourceUrl;
    values.pricing_updated = price.citation.checkedAt;
    result.field_states.input_price = 'verified';
    result.field_states.output_price = 'verified';
    result.field_states.cached_input_price = price.cachedInput === null ? 'unverified' : 'verified';
  }
  for (const column of ['input_price', 'output_price', 'cached_input_price']) {
    const value = values[column];
    if (value == null || !Number.isFinite(Number(value)) || Number(value) < 0
      || (Number(value) === 0 && result.field_states[column] !== 'verified')) {
      values[column] = null;
      result.field_states[column] = 'unverified';
    }
  }
  // The ElevenAPI list quotes $0.08 per thousand characters, not per token.
  if (model.id === 'elevenlabs-multilingual-v2' && model.provider_id === 'elevenlabs') {
    values.input_price = 80;
    values.pricing_source = 'https://elevenlabs.io/pricing/api';
    values.pricing_updated = '2026-12-29';
    result.field_states.input_price = 'verified';
  }
  // A model the vendor has shut down is never current, whatever the cache,
  // catalogue or price list still says. Its last recorded figures stay on its
  // own page as history; status keeps it out of ranked and priced views.
  const retirement = getModelLifecycleOverride(model.id);
  if (retirement) {
    values.status = retirement.status;
    values.api_available = false;
    values.notes = retirement.notes;
    result.field_states.status = 'verified';
    result.field_states.api_available = 'verified';
    result.retirement = {
      routedTo: retirement.routedTo,
      routedOn: retirement.routedOn,
      retiredOn: retirement.retiredOn ?? null,
      sourceUrl: retirement.sourceUrl,
      checkedAt: retirement.checkedAt ?? null,
      notes: retirement.notes,
    };
  }
  return result;
}

// Legacy comparison tables assume one global price and complete scalar specs.
export function hasScopedModelFields(id: string): boolean {
  const entry = catalog.get(id);
  return Boolean(getModelFieldReview(id) || (entry && !entry.officialPricing) || entry?.pricingConditions);
}
