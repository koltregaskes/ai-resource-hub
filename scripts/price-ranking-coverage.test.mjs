// Price-ranked pages (/cheapest/, /calculator/, /context-window/ and the other
// pages built on getModelsByCategory) must include every language model whose
// token price the Hub has read from the vendor's own page.
import './lib/register-typescript.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

const { getModels, getModelsByCategory, isCurrentlyPricedModel } = await import('../src/db/pg-cache.ts');
const { hasScopedModelFields } = await import('./lib/public-model-fields.ts');
const { isPubliclyVerifiedModel } = await import('../src/data/model-verification.ts');

const officiallyPriced = getModels().filter(model =>
  model.category === 'llm'
  && isPubliclyVerifiedModel(model)
  && model.token_price_citation
  && model.input_price != null && model.output_price != null
  && !hasScopedModelFields(model.id));

test('a retired or redirected model is never current, even with a cited price', () => {
  const cited = officiallyPriced[0];
  assert.equal(isCurrentlyPricedModel(cited), true);
  for (const status of ['retired', 'deprecated']) assert.equal(isCurrentlyPricedModel({ ...cited, status }), false, status);
});

test('the official price list covers some language models', () => {
  assert.ok(officiallyPriced.length > 0, 'fixture is empty: no language model has an official token price');
});

test('every language model with a vendor-verified price is in the price-ranked set', () => {
  const ranked = new Set(getModelsByCategory('llm').map(model => model.id));
  const missing = officiallyPriced.filter(model => !ranked.has(model.id))
    .map(model => `${model.id} ($${model.input_price} in / $${model.output_price} out, checked ${model.token_price_citation.checkedAt})`);
  assert.deepEqual(missing, [], `left out of price-ranked pages despite a vendor-verified price:\n  ${missing.join('\n  ')}`);
});

test('a ranked model keeps the price and source shown on the official price list', () => {
  const ranked = new Map(getModelsByCategory('llm').map(model => [model.id, model]));
  for (const model of officiallyPriced) {
    const row = ranked.get(model.id);
    if (!row) continue; // reported by the coverage test above
    assert.equal(row.input_price, model.input_price, model.id);
    assert.equal(row.output_price, model.output_price, model.id);
    assert.equal(row.token_price_citation.sourceUrl, model.token_price_citation.sourceUrl, model.id);
  }
});

test('models without a comparable price stay out of the price-ranked set', () => {
  for (const model of getModelsByCategory('llm')) {
    assert.ok(Number.isFinite(model.input_price) && Number.isFinite(model.output_price), model.id);
    assert.ok(!hasScopedModelFields(model.id), model.id);
  }
});
