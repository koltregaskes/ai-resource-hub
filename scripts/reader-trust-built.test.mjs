// Run after `npm run build`. Reads the pages a visitor gets and checks the
// things that cost the site a knowledgeable reader's trust.
//   DIST_DIR=dist node --test scripts/reader-trust-built.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve(process.env.DIST_DIR ?? 'dist');
const read = file => fs.readFileSync(path.join(dist, file), 'utf8');
const main = html => html.slice(html.indexOf('<main'), html.lastIndexOf('</main>'));
const text = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;|’/g, "'").replace(/\s+/g, ' ');
const page = route => text(main(read(`${route.replace(/^\/|\/$/g, '')}/index.html`)));
const models = JSON.parse(read('data/models-latest.json')).models;

test('rendered price histories never divide by zero', () => {
  const invalid = fs.readdirSync(path.join(dist, 'models')).filter(id => {
    const file = 'models/' + id + '/index.html';
    return fs.existsSync(path.join(dist, file)) && /(?:NaN|Infinity)\s*%/.test(text(main(read(file))));
  });
  assert.deepEqual(invalid, []);
});

test('ElevenAPI Multilingual v2: $0.08 per 1,000 characters, checked 2026-12-29', () => {
  const body = page('/models/elevenlabs-multilingual-v2/');
  assert.match(body, /\$80\.00 per 1M characters/);
  assert.match(body, /elevenlabs\.io\/pricing\/api/);
  assert.equal(models.find(m => m.id === 'elevenlabs-multilingual-v2')?.input_price, 80);
});

test('historical models do not advertise live offers in JSON-LD or downloads', () => {
  for (const id of ['gpt-5', 'gpt-4o', 'claude-sonnet-4.5', 'muse-spark-1.3-contributor']) {
    assert.doesNotMatch(read('models/' + id + '/index.html'), /"@type"\s*:\s*"Offer"/, id);
    assert.equal(models.find(m => m.id === id)?.status, 'retired', id);
  }
  assert.deepEqual(JSON.parse(read('data/ai-models-comparison.json')).models, models);
  const gone = models.filter(m => m.lifecycle);
  assert.ok(gone.length >= 40, `only ${gone.length} retired or redirected records`);
  assert.deepEqual(gone.filter(m => m.input_price != null || m.output_price != null).map(m => m.id), []);
  // Retired and redirected rows alike, matched by name and provider.
  const rows = csvRows();
  for (const model of gone) {
    const row = rows.find(r => r.Model === model.model && r.Provider === model.provider);
    assert.ok(row, `${model.id} is missing from the CSV`);
    assert.deepEqual([row['Input or unit price (USD)'], row['Output price (USD)']], ['', ''], `${model.id} is priced in the CSV`);
  }
  assert.match(read('data/ai-models-comparison.csv'), /^Model,Provider,Category,Status,.*Price unit/);
  assert.equal(models.find(m => m.id === 'gpt-5.6-luna')?.input_price, 0.2);
});

test('Google redirects are neither live originals nor failed endpoints', () => {
  for (const [id, target] of Object.entries({
    'gemini-4-argon': 'gemini-4-carbon',
    'gemini-omni-1.1-flash': 'gemini-omni-1.2-flash',
    'gemini-2.5-pro': 'gemini-3.8-flash',
    'gemini-2.5-flash': 'gemini-3.5-flash-lite',
    'gemini-3.5-flash': 'gemini-3.6-flash',
  })) {
    const html = read('models/' + id + '/index.html');
    assert.ok(html.includes('data-routed-to="' + target + '"'), id);
    assert.doesNotMatch(text(main(html)), /Retired by the vendor|Vendor lifecycle status active|API Available Yes/i, id);
    assert.equal(models.find(m => m.id === id)?.status, 'deprecated', id);
    assert.ok(!read('calculator/index.html').includes('href="/models/' + id + '/"'), id);
  }
});

// Vendor shutdowns read on 2026-12-29 (see scripts/vendor-retirements.test.mjs for the full register).
const SHUT_DOWN = [
  ['gpt-5', 'GPT-5 Nano'],
  ['o3', null],
  ['claude-sonnet-4.5', null],
  ['gpt-4o', null],
];

test('a model the vendor has shut down says so on its page and shows no current-price stamp', () => {
  const wrong = [];
  for (const [id] of SHUT_DOWN) {
    const body = page(`/models/${id}/`);
    if (!/Retired by the vendor/.test(body)) wrong.push(`/models/${id}/ has no retirement notice`);
    if (/API Available Yes/.test(body)) wrong.push(`/models/${id}/ says "API Available Yes"`);
    if (/Price Updated/.test(body)) wrong.push(`/models/${id}/ shows a "Price Updated" date`);
  }
  assert.deepEqual(wrong, []);
});

test('price-ranked pages list the vendors\' current flagships and no shut-down model', () => {
  const cheapest = page('/cheapest/');
  const calculator = page('/calculator/');
  assert.match(calculator, /GPT-6\.3 Astra OpenAI \$8\.00 \$40\.00/);
  const wrong = [];
  for (const name of ['GPT-6.2 Astra', 'Claude Fable 5.2', 'Gemini 4 Carbon', 'Grok 4.7']) {
    if (!cheapest.includes(name)) wrong.push(`/cheapest/ omits ${name}`);
  }
  for (const name of ['GPT-5 Nano', 'GPT-4.1 Nano', 'Claude Sonnet 4.5']) {
    if (cheapest.includes(`${name} `)) wrong.push(`/cheapest/ ranks ${name}, which its vendor has shut down`);
  }
  if (/GPT-5 OpenAI \$1\.25/.test(calculator)) wrong.push('/calculator/ offers GPT-5 at $1.25, shut down on 11 Dec 2026');
  assert.deepEqual(wrong, []);
});

test('no image, video, voice, speech or sound page prices or sizes its model in tokens', () => {
  const wrong = [];
  for (const model of models.filter(entry => entry.category && entry.category !== 'llm')) {
    const file = `models/${model.id}/index.html`;
    if (!fs.existsSync(path.join(dist, file))) continue;
    const body = text(main(read(file)));
    // Some image models really are billed per token; that is allowed only where
    // the page cites the vendor page for a token price unit.
    const vendorTokenPrice = /Vendor page \(checked \d{4}-\d{2}-\d{2} ?\)/.test(body) && body.includes('Price unit per 1M tokens');
    const hits = ['per 1M tokens', 'tok/s'].filter(unit => body.includes(unit) && !(unit === 'per 1M tokens' && vendorTokenPrice));
    if (hits.length) wrong.push(`${model.id} (${model.category}): ${hits.join(', ')}`);
  }
  assert.deepEqual(wrong, [], `${wrong.length} non-language model pages use token units`);
});

test('no page prints a placeholder social handle for a named person', () => {
  const wrong = [];
  for (const route of ['/people/', '/twitter/', '/youtube/']) {
    const hits = [...new Set(read(`${route.slice(1)}index.html`).match(/@?[A-Za-z_]*aboroshii[A-Za-z_]*/g) ?? [])];
    if (hits.length) wrong.push(`${route}: ${hits.join(', ')}`);
  }
  assert.deepEqual(wrong, []);
});

test('the Epoch caption states the 365-day window instead of promising the highest score', () => {
  const body = page('/benchmarks/gpqa-diamond/');
  assert.ok(!/we show the highest score and its setting\./.test(body), 'caption still promises "the highest score" without a time limit');
  assert.match(body, /from runs started in the last 365 days/);
  assert.match(body, /older run at a higher setting is not shown/i);
});

function csvRows() {
  const records = [[]];
  let cell = '', quoted = false;
  const source = read('data/ai-models-comparison.csv');
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { records.at(-1).push(cell); cell = ''; }
    else if (char === '\n') { records.at(-1).push(cell.replace(/\r$/, '')); cell = ''; records.push([]); }
    else cell += char;
  }
  if (cell || records.at(-1).length) records.at(-1).push(cell);
  const [header, ...rows] = records.filter(record => record.length);
  return rows.map(row => Object.fromEntries(header.map((name, i) => [name, row[i] ?? ''])));
}

test('every current vendor reading is what the built pages and downloads show', () => {
  const today = new Date().toISOString().slice(0, 10);
  const { readings } = JSON.parse(fs.readFileSync(new URL('./fixtures/vendor-price-readings.json', import.meta.url), 'utf8'));
  const current = readings.filter(r => r.applies_from <= today && (!r.applies_to || today <= r.applies_to));
  assert.ok(current.length > 0, `no reading applies on ${today}`);
  const rows = csvRows();
  const calculator = read('calculator/index.html').split('<tr ');
  for (const reading of current) {
    const id = reading.model_id;
    const expected = [reading.input, reading.output];
    const model = models.find(m => m.id === id);
    assert.ok(model, `${id} is missing from the JSON download`);
    assert.deepEqual([model.input_price, model.output_price], expected, `${id}: JSON download`);
    const row = rows.find(r => r.Model === model.model && r.Provider === model.provider);
    assert.deepEqual([Number(row?.['Input or unit price (USD)']), Number(row?.['Output price (USD)'])], expected, `${id}: CSV download`);
    const body = main(read(`models/${id}/index.html`));
    const card = label => Number(body.match(new RegExp(`>${label} Price</p>\\s*<p[^>]*>\\$([\\d.]+)<`))?.[1]);
    assert.deepEqual([card('Input'), card('Output')], expected, `${id}: model page`);
    const calc = calculator.find(chunk => chunk.includes(`href="/models/${id}/"`)) ?? '';
    const shown = [...calc.matchAll(/>\$([\d.]+)<\/td>/g)].slice(0, 2).map(m => Number(m[1]));
    assert.deepEqual(shown, expected, `${id}: calculator row`);
    // Read the numbers the calculator multiplies, not the text beside them.
    const sum = name => Number(calc.match(new RegExp(`\\bdata-${name}-price="([^"]+)"`))?.[1]);
    assert.deepEqual([sum('input'), sum('output')], expected, `${id}: calculator sum`);
  }
});
