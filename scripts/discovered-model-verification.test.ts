import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { VERIFIED_BENCHMARK_SCORE_EVIDENCE } from './benchmark-score-evidence';

const loader = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const fromRepo = (file: string) => pathToFileURL(path.resolve(file)).href;
const discoveryNote = 'Auto-tracked from OpenRouter discovery (openai/example); awaiting official verification.';
const launchUrl = 'https://openai.com/index/introducing-gpt-5-2/';
const releaseDate = '2025-12-11';

function run(cwd: string, script: string) {
  const result = spawnSync(process.execPath, ['--import', loader, '--input-type=module', '-e', script], {
    cwd, encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout;
}

test('release desk promotes exact model evidence into the composite without publishing discovery prices', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'airh-model-verification-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'data/pg-cache'), { recursive: true });
  mkdirSync(path.join(dir, 'public/data'), { recursive: true });
  const models = ['GPT-5.2', 'GPT Provider Only', 'GPT Router Only'].map((name, index) => ({
    id: ['gpt-5.2', 'gpt-provider-only', 'gpt-router-only'][index],
    name, provider_id: 'openai', provider_name: 'OpenAI', provider_colour: '#000',
    category: 'llm', status: 'tracking', released: releaseDate,
    notes: discoveryNote, input_price: 4, output_price: 18, pricing_source: 'openrouter.ai/api/v1/models',
  }));
  const scores = VERIFIED_BENCHMARK_SCORE_EVIDENCE.filter(row => row.modelId === 'gpt-5.2').slice(0, 2);
  assert.equal(scores.length, 2);
  const write = (file: string, data: unknown) => writeFileSync(path.join(dir, file), JSON.stringify(data));
  write('data/pg-cache/models.json', models);
  write('data/pg-cache/benchmarks.json', scores.map(row => ({
    id: row.benchmarkId, name: row.benchmarkId, category: 'reasoning', weight: 1, scale_max: 100,
  })));
  write('data/pg-cache/benchmark_scores.json', scores.map(row => ({
    model_id: row.modelId, benchmark_id: row.benchmarkId, score: row.score,
    source: row.source, source_url: row.sourceUrl, measured_at: row.measuredAt, model_category: 'llm',
  })));
  write('public/data/model-release-desk.json', {
    labUpdates: { openai: models.map((model, index) => ({
      title: 'Introducing ' + model.name,
      date: releaseDate,
      url: [launchUrl, 'https://developers.openai.com/api/docs/models', 'https://openrouter.ai/openai/gpt-router-only'][index],
    })) },
  });

  const clock = `await import('${fromRepo('src/data/model-prices.ts')}'); import { mock } from 'node:test'; mock.timers.enable({ apis: ['Date'], now: new Date('2026-01-02T12:00:00Z') });`;
  const check = `
    import assert from 'node:assert/strict';
    const { getMetaLeaderboard } = await import('${fromRepo('src/data/hub-dashboard.ts')}');
    const { getRankableModelsByCategory } = await import('${fromRepo('src/db/pg-cache.ts')}');
    const [entry] = getMetaLeaderboard();
    assert.equal(entry.id, 'gpt-5.2');
    assert.equal(entry.benchmarkCount, 2);
    assert.deepEqual(entry.modelVerification, { sourceUrl: '${launchUrl}', checkedAt: '2026-01-02' });
    assert.equal(entry.inputPrice, null);
    assert.equal(entry.outputPrice, null);
    assert.deepEqual(getRankableModelsByCategory('llm').map(model => model.id), ['gpt-5.2']);
  `;
  const before = run(dir, `${clock}
    const { getMetaLeaderboard } = await import('${fromRepo('src/data/hub-dashboard.ts')}');
    console.log(getMetaLeaderboard().length);
  `);
  assert.equal(before.trim(), '0');
  run(dir, `${clock}
    process.argv.push('--public-only');
    await import('${fromRepo('scripts/generate-release-desk.ts')}');
  `);
  run(dir, clock + check);

  const cachePath = path.join(dir, 'data/pg-cache/models.json');
  const promoted = readFileSync(cachePath, 'utf8');
  assert.equal(JSON.parse(promoted)[0].notes, null);
  assert.deepEqual(JSON.parse(promoted).slice(1), models.slice(1));
  run(dir, `${clock}
    process.argv.push('--public-only');
    await import('${fromRepo('scripts/generate-release-desk.ts')}');
  `);
  assert.equal(readFileSync(cachePath, 'utf8'), promoted);
});

test('rerunning OpenRouter preserves the notes on an already reviewed model', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'airh-openrouter-rerun-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const schema = fromRepo('src/db/schema.ts');
  const scraper = fromRepo('scripts/scrapers/openrouter.ts');
  const model = { id: 'openai/verification-fixture', name: 'OpenAI: Verification Fixture', pricing: { prompt: '0.000001', completion: '0.000002' } };
  run(dir, `
    const { getDB } = await import('${schema}');
    const db = getDB();
    db.exec("INSERT INTO providers (id, name) VALUES ('openai', 'OpenAI')");
    db.close();
  `);
  const scrape = `globalThis.fetch = async () => Response.json({ data: [${JSON.stringify(model)}] }); await import('${scraper}');`;
  assert.match(run(dir, scrape), /Auto-tracked 1 new models/);
  run(dir, `
    import assert from 'node:assert/strict';
    const { getDB } = await import('${schema}');
    const db = getDB();
    const id = 'verification-fixture';
    assert.match(db.prepare('SELECT notes FROM models WHERE id = ?').get(id).notes, /awaiting official verification/);
    db.prepare('UPDATE models SET notes = ? WHERE id = ?').run('Verified by the official model launch.', id);
    db.close();
  `);
  assert.match(run(dir, scrape), /Matched 1 models/);
  run(dir, `
    import assert from 'node:assert/strict';
    const { getDB } = await import('${schema}');
    const db = getDB();
    assert.equal(db.prepare('SELECT notes FROM models WHERE id = ?').get('verification-fixture').notes, 'Verified by the official model launch.');
    db.close();
  `);
});

test('verified model-specific official list prices can establish a discovered identity', async () => {
  const { verifyDiscoveredModel } = await import('./lib/discovered-model-verification');
  const { getOfficialTokenPrice, todayUtcIso } = await import('../src/data/model-prices');
  const today = todayUtcIso();
  const price = getOfficialTokenPrice('grok-4.7', 'xai', today);
  assert.ok(price);
  const grok = { id: 'grok-4.7', provider_id: 'xai', notes: discoveryNote };
  assert.deepEqual(verifyDiscoveredModel(grok, null, today), {
    ...grok, notes: null,
    model_verification: { sourceUrl: 'https://docs.x.ai/developers/models', checkedAt: price.citation.checkedAt },
  });
  for (const noMatch of [{ ...grok, id: 'grok-4.7-pro' }, { ...grok, provider_id: 'openai' }]) {
    assert.equal(verifyDiscoveredModel(noMatch, null, today), noMatch);
  }
  assert.equal(verifyDiscoveredModel(grok, null, '2026-11-24'), grok);
});
