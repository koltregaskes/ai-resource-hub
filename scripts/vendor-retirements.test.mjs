// A model the vendor has shut down must not be published as live: not as
// "active" or "tracking", not as API-available, and not in any ranked,
// priced or comparison view. Its own page stays, marked as retired.
import './lib/register-typescript.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const catalog = await import('./model-catalog.ts');
const { getModels, getModelsByCategory, getPublicModelsByCategory, getRankableModelsByCategory,
  getRecentModels, getModelsByProviderGrouped, getModelCounts, getLLMModelsFromDB } = await import('../src/db/pg-cache.ts');
const { getModelById } = await import('../src/db/queries.ts');

// Vendor readings taken on 29 December 2026. Each id is the site's model id.
const SHUT_DOWN = [
  // https://docs.mistral.ai/models
  ['mistral-nemo', '2026-07-31'], ['mistral-small-3.1', '2025-11-30'], ['pixtral-large', '2026-05-31'],
  ['mistral-medium-3', '2026-08-31'], ['mistral-large-2', '2025-03-30'],
  // https://platform.claude.com/docs/en/release-notes/overview
  ['claude-opus-4.8-fast', '2026-11-30'],
  // https://developers.openai.com/api/docs/deprecations
  ['gpt-5', '2026-12-11'], ['gpt-5-mini', '2026-12-11'], ['gpt-5-nano', '2026-12-11'], ['gpt-5-pro', '2026-12-11'],
  ['o3', '2026-12-11'], ['o3-pro', '2026-12-11'], ['gpt-4.1-nano', '2026-10-23'], ['gpt-image-1', '2026-10-23'],
  ['o1', '2026-10-23'], ['o3-mini', '2026-10-23'], ['o4-mini', '2026-10-23'], ['dall-e-3', '2026-05-12'],
  ['dall-e-3-hd', '2026-05-12'], ['o1-mini', '2025-10-27'], ['gpt-4.5', '2025-07-14'], ['gpt-4o', '2026-10-23'],
  // https://help.openai.com/en/articles/20001152-what-to-know-about-the-sora-discontinuation
  ['sora', '2026-04-26'], ['sora-turbo', '2026-04-26'],
  // https://platform.claude.com/docs/en/about-claude/model-deprecations
  ['claude-sonnet-4.5', '2026-11-30'], ['claude-opus-4.1', '2026-08-05'], ['claude-opus-4', '2026-06-15'], ['claude-sonnet-4', '2026-06-15'],
  ['claude-3.7-sonnet', '2026-02-19'], ['claude-haiku-3.5', '2026-02-19'], ['claude-3-opus', '2026-01-05'], ['claude-3.5-sonnet', '2025-10-28'],
  // https://ai.google.dev/gemini-api/docs/deprecations
  // Rerouted Gemini IDs are checked separately.
  ['imagen-4', '2026-08-17'], ['veo-3', '2026-06-30'], ['veo-2', '2026-06-30'], ['gemini-3-pro', '2026-03-09'], ['imagen-3', '2025-11-10'],
  // https://dev.meta.ai/docs/pricing-rate-limits
  ['muse-spark-1.3-contributor', '2026-12-16'], ['muse-spark-1.2-contributor', '2026-12-16'],
];
const models = new Map(getModels().map(model => [model.id, model]));

test('every shut-down model in the reading exists in the published catalogue', () => {
  for (const [id] of SHUT_DOWN) assert.ok(models.has(id), `${id} is not in data/pg-cache/models.json`);
});

test('a shut-down model is published as retired, not API-available, with the vendor notice and its date', () => {
  const wrong = [];
  for (const [id, retiredOn] of SHUT_DOWN) {
    const model = models.get(id);
    const page = getModelById(id);
    if (model.status !== 'retired') wrong.push(`${id}: status "${model.status}" (vendor shut it down on ${retiredOn})`);
    if (model.api_available) wrong.push(`${id}: API available`);
    if (model.retirement?.retiredOn !== retiredOn) wrong.push(`${id}: retirement date ${model.retirement?.retiredOn ?? 'missing'}, vendor says ${retiredOn}`);
    if (!/^https:\/\//.test(model.retirement?.sourceUrl ?? '')) wrong.push(`${id}: no vendor notice link`);
    if (page?.status !== 'retired' || page?.apiAvailable) wrong.push(`${id}: model page data still live`);
  }
  assert.deepEqual(wrong, []);
});

test('no shut-down model appears in a ranked, priced, recent or comparison view', () => {
  const retired = new Set(SHUT_DOWN.map(([id]) => id));
  const views = {
    'price-ranked pages (getModelsByCategory)': ['llm', 'image', 'video', 'voice', 'speech', 'sound'].flatMap(c => getModelsByCategory(c)),
    'model directory (getPublicModelsByCategory)': ['llm', 'image', 'video', 'voice', 'speech', 'sound'].flatMap(c => getPublicModelsByCategory(c)),
    'leaderboard and head-to-head (getRankableModelsByCategory)': getRankableModelsByCategory('llm'),
    'comparison table (getLLMModelsFromDB)': getLLMModelsFromDB(),
    'recent releases (getRecentModels)': getRecentModels(400),
    'lab pages (getModelsByProviderGrouped)': ['openai', 'anthropic', 'google', 'meta'].flatMap(p => Object.values(getModelsByProviderGrouped(p)).flat()),
  };
  const leaks = [];
  for (const [view, rows] of Object.entries(views)) {
    for (const row of rows) if (retired.has(row.id)) leaks.push(`${row.id} in ${view}`);
  }
  assert.deepEqual(leaks, []);
  const counted = getModels().filter(model => model.status === 'active' && retired.has(model.id));
  assert.deepEqual(counted.map(model => model.id), [], 'retired models counted as active');
  assert.ok(Object.values(getModelCounts()).every(Number.isFinite));
});

test('each retirement names a vendor page, a date and the day it was read', () => {
  for (const row of catalog.VENDOR_RETIREMENTS ?? []) {
    if (row.status === 'deprecated') continue;
    assert.match(row.sourceUrl, /^https:\/\//, row.canonicalId);
    assert.match(row.retiredOn ?? '', /^\d{4}-\d{2}-\d{2}$/, row.canonicalId);
    assert.match(row.checkedAt ?? '', /^\d{4}-\d{2}-\d{2}$/, row.canonicalId);
    assert.ok(row.retiredOn <= row.checkedAt, `${row.canonicalId}: retirement dated after the day it was read`);
  }
  assert.ok((catalog.VENDOR_RETIREMENTS ?? []).length > 0, 'no vendor retirements are recorded');
});

test('the model page keeps a route for retired models and shows the retirement notice', () => {
  const page = fs.readFileSync(new URL('../src/pages/models/[id].astro', import.meta.url), 'utf8');
  assert.match(page, /VENDOR_RETIREMENTS/, 'retired models lose their page (links to them would break)');
  assert.match(page, /<ModelRetirementNotice retirement=\{retirement\} \/>/);
});
