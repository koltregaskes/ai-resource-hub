// Run after `npm run build`. Totals that describe the same thing must agree
// between pages, and a category count must equal the entries a reader can open.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve(process.env.DIST_DIR ?? 'dist');
const read = file => fs.readFileSync(path.join(dist, file), 'utf8');
const text = html => html.replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const main = html => html.slice(html.indexOf('<main'), html.lastIndexOf('</main>'));

test('built pages exist', () => {
  for (const file of ['stats/index.html', 'about/index.html', 'compare/image/index.html', 'compare/video/index.html']) {
    assert.ok(fs.existsSync(path.join(dist, file)), `${file} missing: run npm run build first`);
  }
});

test('/stats/ category counts equal the entries listed in each category directory', () => {
  const stats = text(main(read('stats/index.html')));
  const labels = { image: 'Image Generation', video: 'Video Generation', voice: 'Voice & TTS', speech: 'Speech-to-Text', sound: 'Music & Sound' };
  const wrong = [];
  for (const [category, label] of Object.entries(labels)) {
    const stated = Number(new RegExp(`${label.replace(/[&]/g, '\\$&')} (\\d+) \\(`).exec(stats)?.[1] ?? NaN);
    const page = main(read(`compare/${category}/index.html`));
    const start = page.indexOf('Models in the catalogue');
    const listed = start < 0 ? 0 : new Set([...page.slice(start).matchAll(/href="\/models\/([^"\/]+)\/"/g)].map(match => match[1])).size;
    if (stated !== listed) wrong.push(`${label}: /stats/ says ${stated}, /compare/${category}/ lists ${listed}`);
  }
  assert.deepEqual(wrong, []);
});

test('/stats/ and /about/ state the same number of models, and the categories add up to it', () => {
  const stats = text(main(read('stats/index.html')));
  const about = text(main(read('about/index.html')));
  const statsTotal = Number(/database of (\d+) models/.exec(stats)?.[1] ?? NaN);
  const aboutTotal = Number(/comparisons of (\d+) AI models/.exec(about)?.[1] ?? NaN);
  assert.ok(Number.isFinite(statsTotal) && Number.isFinite(aboutTotal), 'model totals not found in the page text');
  assert.equal(aboutTotal, statsTotal, `/about/ says ${aboutTotal} models, /stats/ says ${statsTotal}`);
  const parts = [...stats.matchAll(/(?:Language Models|Image Generation|Video Generation|Voice & TTS|Speech-to-Text|Music & Sound) (\d+) \(/g)].map(match => Number(match[1]));
  assert.equal(parts.length, 6);
  assert.equal(parts.reduce((sum, n) => sum + n, 0), statsTotal, 'category counts do not add up to the stated total');
});

test('/news/ header counts only the stories its list can show', async () => {
  await import('./lib/register-typescript.mjs');
  const { loadNewsItems } = await import('../src/data/news-digests.ts');
  // The list drops off-topic stories (the same words NewsFilter screens out).
  const offTopic = /\b(bitcoin|ethereum|crypto|photography|lightroom|photoshop|camera)\b/i;
  const listable = loadNewsItems().filter(item => !offTopic.test(`${item.title} ${item.summary ?? ''} ${item.source ?? ''}`)).length;
  const stated = Number(/(\d+) articles ·/.exec(text(main(read('news/index.html'))))?.[1] ?? NaN);
  assert.equal(stated, listable, `/news/ header says ${stated} articles; the list can show ${listable}`);
});
