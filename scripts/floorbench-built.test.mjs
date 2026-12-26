import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Set MAIN_DIST to the clean main build's output directory before running node --test.
test('retain every benchmark page and add five distinct FloorBench routes', () => {
  assert.ok(process.env.MAIN_DIST, 'Set MAIN_DIST to the main build output');
  const before = join(process.env.MAIN_DIST, 'benchmarks');
  const after = join('dist', 'benchmarks');
  const pages = readdirSync(before, { recursive: true }).filter(p => p.endsWith('.html'));
  assert.ok(pages.includes('index.html') && pages.length > 3, 'Incomplete baseline');
  const html = p => readFileSync(join(after, p), 'utf8');
  for (const p of pages) assert.match(html(p), /<body\b/i, p);
  const home = html('index.html');
  assert.match(home, /<h1\b[^>]*>\s*FloorBench\s*<\/h1>/);
  for (const label of ['Image', 'Video', 'Voice', 'Sound Effects', 'Music']) {
    const slug = label.toLowerCase().replace(' ', '-');
    const file = join(slug, 'index.html');
    assert.ok(!pages.includes(file), `Existing route collision: ${slug}`);
    assert.ok(home.includes(`/benchmarks/${slug}/`), slug);
    assert.match(html(file), new RegExp(`<h1[^>]*>\\s*FloorBench ${label}\\s*</h1>`));
  }
});
