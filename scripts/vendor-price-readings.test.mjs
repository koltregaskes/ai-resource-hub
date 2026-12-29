// A published token price must match the dated reading of the vendor's own
// page. Readings live in scripts/fixtures/vendor-price-readings.json.
import './lib/register-typescript.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { getModels, getModelsByCategory } = await import('../src/db/pg-cache.ts');
const { getOfficialTokenPrice } = await import('../src/data/model-prices.ts');
const { readings } = JSON.parse(fs.readFileSync(new URL('./fixtures/vendor-price-readings.json', import.meta.url), 'utf8'));
const today = new Date().toISOString().slice(0, 10);
const applies = (reading, day) => reading.applies_from <= day && (!reading.applies_to || day <= reading.applies_to);

test('every reading names its vendor page, read date and quoted text', () => {
  assert.ok(readings.length > 0);
  for (const reading of readings) {
    assert.match(reading.source_url, /^https:\/\//, reading.model_id);
    assert.match(reading.read_on, /^\d{4}-\d{2}-\d{2}$/, reading.model_id);
    assert.ok(reading.quote.includes('$'), `${reading.model_id}: the quote must carry the price text`);
  }
});

test('the official price list returns each vendor reading on the days it applies', () => {
  for (const reading of readings) {
    for (const day of [reading.applies_from, reading.applies_to].filter(Boolean)) {
      const price = getOfficialTokenPrice(reading.model_id, reading.provider_id, day);
      assert.ok(price, `${reading.model_id}: no official price row on ${day}`);
      assert.deepEqual(
        { input: price.input, output: price.output, cached_input: price.cachedInput },
        { input: reading.input, output: reading.output, cached_input: reading.cached_input },
        `${reading.model_id} on ${day}: vendor page (${reading.source_url}, read ${reading.read_on}) says "${reading.quote}"`,
      );
    }
  }
});

test('model pages and price-ranked pages publish the vendor reading, not an older catalogue price', () => {
  const published = new Map(getModels().map(model => [model.id, model]));
  const ranked = new Map(getModelsByCategory('llm').map(model => [model.id, model]));
  const current = readings.filter(reading => applies(reading, today));
  assert.ok(current.length > 0, `no reading applies on ${today}; add a newer dated reading`);
  for (const reading of current) {
    for (const [where, rows] of [['model page', published], ['price-ranked pages', ranked]]) {
      const model = rows.get(reading.model_id);
      assert.ok(model, `${reading.model_id} is missing from ${where}`);
      assert.deepEqual(
        { input: model.input_price, output: model.output_price },
        { input: reading.input, output: reading.output },
        `${reading.model_id} on ${where}: vendor page (${reading.source_url}, read ${reading.read_on}) says "${reading.quote}"`,
      );
      assert.equal(model.token_price_citation?.sourceUrl, new URL(reading.source_url).href, `${reading.model_id}: price must cite the vendor page`);
    }
  }
});
