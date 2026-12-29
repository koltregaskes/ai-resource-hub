// Prices and sizes must carry the unit the vendor bills in. Only language
// models are priced and sized in tokens.
import './lib/register-typescript.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const page = fs.readFileSync(new URL('../src/pages/models/[id].astro', import.meta.url), 'utf8');
const loadUnits = () => import('../src/lib/model-units.ts');

test('the model page takes its price and size units from the model category', async () => {
  assert.match(page, /modelUnits\(model\.category/, 'the model page does not look up units by category');
  const cards = page.slice(page.indexOf('<!-- Stats grid -->'), page.indexOf('<!-- Details row -->'));
  assert.ok(cards.length > 0, 'stats grid not found');
  assert.ok(!/>per 1M tokens</.test(cards), 'a price card hard-codes "per 1M tokens" for every category');
  assert.ok(!/>tokens</.test(cards), 'a size card hard-codes "tokens" for every category');
  assert.ok(!/\} tok\/s`/.test(page.slice(page.indexOf('<!-- Details row -->'), page.indexOf('<!-- Details row -->') + 2500)), 'speed hard-codes tok/s for every category');
});

test('each category is labelled in the unit recorded for it', async () => {
  const { modelUnits } = await loadUnits();
  assert.equal(modelUnits('llm').priceUnit, 'per 1M tokens');
  assert.equal(modelUnits('llm').tokenPriced, true);
  assert.equal(modelUnits('image').priceUnit, 'per image');
  assert.equal(modelUnits('video').priceUnit, 'per second of video');
  assert.equal(modelUnits('speech').priceUnit, 'per minute of audio');
  assert.equal(modelUnits('voice').priceUnit, 'per 1M characters');
  assert.equal(modelUnits('voice', 'voice-cloning').priceUnit, 'per minute generated');
  for (const category of ['image', 'video', 'speech', 'voice', 'sound', 'something-new']) {
    const units = modelUnits(category);
    assert.equal(units.tokenPriced, false, category);
    for (const text of [units.priceUnit, units.contextUnit, units.maxOutputUnit, units.speedUnit, units.priceUnitShort]) {
      assert.ok(!/token|tok\/s/i.test(text), `${category}: "${text}" mentions tokens`);
    }
  }
});

test('a yes/no field without evidence reads Unverified, never No', async () => {
  const { formatFlag } = await loadUnits();
  assert.equal(formatFlag(null), 'Unverified');
  assert.equal(formatFlag(undefined), 'Unverified');
  assert.equal(formatFlag(false, 'unverified'), 'Unverified');
  assert.equal(formatFlag(false, 'verified'), 'No');
  assert.equal(formatFlag(true, 'verified'), 'Yes');
  assert.equal(formatFlag(1), 'Yes');
  assert.match(page, /formatFlag\(model\.api_available, model\.field_states\?\.api_available\)/);
  assert.match(page, /formatFlag\(model\.open_source, model\.field_states\?\.open_source\)/);
});
