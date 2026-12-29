import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from 'parse5';

// rooms-os-hub #2444: MiniMax M4 page and the M3 successor link.
const registry = JSON.parse(readFileSync(new URL('./model-field-reviews.json', import.meta.url), 'utf8'));
const m4 = registry.find(row => row.id === 'minimax-m4');
const m3 = registry.find(row => row.id === 'minimax-m3');
const minimaxHosts = new Set(['platform.minimax.io', 'www.minimax.io', 'code.minimax.io', 'github.com']);
const rateKeys = ['inputPrice', 'outputPrice', 'cachedInputPrice'];

const attr = (node, key) => node.attrs?.find(entry => entry.name === key)?.value;
const text = node => node.value ?? (node.childNodes ?? []).map(text).join('').replace(/\s+/g, ' ');
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.childNodes ?? []) {
    const match = find(child, predicate);
    if (match) return match;
  }
}
function section(node, key, value = '') {
  const found = find(node, current => attr(current, key) === value);
  assert.ok(found, `missing ${key} ${value}`);
  return found;
}
const builtPage = id => readFileSync(new URL(`../dist/models/${id}/index.html`, import.meta.url), 'utf8');

test('M4 and M3 evidence comes only from MiniMax pages, with unknowns left unverified', () => {
  assert.ok(m4 && m3);
  assert.equal(m4.pageOnly, true);
  assert.equal(m3.pageOnly, true);
  assert.deepEqual(rateKeys.map(key => m4.fields[key].value), [0.8, 3.1, 0.05]);
  assert.deepEqual(rateKeys.map(key => m3.fields[key].value), [0.3, 1.2, 0.06]);
  for (const row of [m4, m3]) {
    for (const field of Object.values(row.fields)) {
      assert.ok(minimaxHosts.has(new URL(field.sourceUrl).hostname), field.sourceUrl);
      if (field.value === null && row.id === 'minimax-m4' && field.verification === 'unverified') assert.ok(field.reason);
    }
  }
  for (const claim of m4.claims) assert.ok(minimaxHosts.has(new URL(claim.sourceUrl).hostname));
  assert.equal(m4.fields.openSource.value, false);
  assert.match(m4.fields.openSource.reason, /safety evaluations/);
  assert.match(m3.fields.pricingConditions.value, /512k/);
  assert.equal(m3.successor.id, 'minimax-m4');
});

test('built M4 page labels the claims as MiniMax\'s and links independent results', () => {
  const html = builtPage('minimax-m4');
  // /models/[id] redirects to the 404 page when the catalogue (data/pg-cache/models.json) has no row for the id;
  // the stub has no lang and no <main>. The minimax-m4 row arrives with main's 3 Dec 2026 data refresh.
  assert.match(html, /<main[\s>]/, 'M4 page is a redirect stub: no minimax-m4 row in data/pg-cache/models.json on this base');
  const page = parse(html);
  const claims = section(page, 'aria-label', 'Vendor claims');
  assert.match(text(claims), /MiniMax's claims/);
  assert.match(text(claims), /not independently confirmed/);
  assert.doesNotMatch(text(claims), /OpenAI/);
  assert.match(text(section(page, 'data-vendor-claim')), /MiniMax's claim: On FrontierCode-AA 2\.0/);
  assert.match(text(section(page, 'data-model-field', 'maxOutput')), /Unverified/);
  assert.match(text(section(page, 'data-model-field', 'apiId')), /MiniMax-M4/);
  assert.match(text(section(page, 'data-model-field', 'inputPrice')), /\$0\.80 per 1M tokens/);
  assert.match(text(section(page, 'data-model-field', 'pricingConditions')), /no long-context or priority tier/);
  assert.match(text(section(page, 'data-independent-results')), /Artificial Analysis/);
});

test('built M3 page keeps its own prices and links to M4 as successor', () => {
  const page = parse(builtPage('minimax-m3'));
  const relationship = section(page, 'data-model-successor');
  section(relationship, 'href', '/models/minimax-m4/');
  assert.match(text(relationship), /MiniMax announcement/);
  assert.match(text(section(page, 'data-model-field', 'inputPrice')), /\$0\.30 per 1M tokens/);
});
