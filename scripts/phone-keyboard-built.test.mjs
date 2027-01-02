// Run after `npm run build`. Drives the built site in a browser at phone width.
//   DIST_DIR=dist node --test scripts/phone-keyboard-built.test.mjs
// Browser: PLAYWRIGHT_EXECUTABLE_PATH, else PLAYWRIGHT_CHANNEL, else Playwright's own Chromium.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from '@playwright/test';

const dist = path.resolve(process.env.DIST_DIR ?? 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain' };

let server;
let browser;
let origin;

before(async () => {
  assert.ok(fs.existsSync(path.join(dist, 'index.html')), `${dist}/index.html missing: run npm run build first`);
  server = http.createServer((request, response) => {
    let file = path.join(dist, decodeURIComponent(new URL(request.url, 'http://x').pathname));
    if (!file.startsWith(dist)) { response.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { response.writeHead(404).end('not found'); return; }
    response.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  const channel = process.env.PLAYWRIGHT_CHANNEL;
  browser = await chromium.launch(executablePath ? { executablePath } : channel ? { channel } : {});
});

after(async () => {
  await browser?.close();
  await new Promise(resolve => server?.close(resolve));
});

async function phonePage(route, width = 390) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const page = await context.newPage();
  await page.goto(origin + route, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  return { context, page };
}

for (const width of [320, 360, 390]) {
  test(`calculator at ${width}px: keyboard exposes the full answer beside its name`, async () => {
    const { context, page } = await phonePage('/calculator/', width);
    try {
      const region = page.locator('[data-airh-scroll-region]').filter({ has: page.locator('#calc-results') });
      await region.focus();
      for (let i = 0; i < 25; i++) await page.keyboard.press('ArrowRight');
      await page.waitForFunction(() => {
        const r = document.querySelector('#calc-results').closest('[data-airh-scroll-region]');
        // Wait for the true end: one pixel short leaves the last cell just outside the box.
        return r.scrollLeft + r.clientWidth >= r.scrollWidth - 0.5;
      }, null, { timeout: 3000 });
      const rows = await region.evaluate(r => {
        const box = r.getBoundingClientRect();
        return [...r.querySelectorAll('#calc-results tr')].filter(row => row.offsetWidth && row.cells.length === 4).map(row => {
          const label = row.cells[0].getBoundingClientRect();
          const answer = row.cells[3].getBoundingClientRect();
          return [label.left >= box.left - 1, label.right <= answer.left + 1, answer.right <= box.right + 1, row.cells[3].innerText.includes('$')];
        });
      });
      assert.ok(rows.length > 0);
      assert.deepEqual(rows.filter(row => !row.every(Boolean)), [], 'name or monthly cost clipped or overlapping');
    } finally { await context.close(); }
  });
}

test('news header, hydrated cards and empty search agree', async () => {
  const { context, page } = await phonePage('/news/');
  try {
    const total = parseInt(await page.locator('.airh-landing-head p').first().innerText(), 10);
    const search = page.getByLabel('Search articles');
    const cards = page.locator('.airh-news-story:visible');
    assert.ok(total > 0);
    assert.equal(await cards.count(), total);
    await page.locator('#news-filters-toggle').click({ timeout: 5000 });
    await search.fill('zzzz-no-matching-article-923818');
    await page.getByText('No articles found', { exact: true }).waitFor({ timeout: 4000 });
    assert.equal(await cards.count(), 0);
    await search.fill('');
    await cards.first().waitFor({ timeout: 4000 });
    assert.equal(await cards.count(), total);
  } finally { await context.close(); }
});

// For every table wider than its scroll region: scroll fully right, then report
// whether the label cell of the first body row is still inside the region.
const measureWideTables = () => [...document.querySelectorAll('[data-airh-scroll-region]')]
  .filter(region => region.querySelector(':scope > table') && region.scrollWidth > region.clientWidth + 1 && region.getBoundingClientRect().width > 0)
  .map(region => {
    const hint = region.previousElementSibling;
    const cue = Boolean(hint?.classList.contains('airh-table-scroll-hint') && !hint.hidden && hint.getBoundingClientRect().height > 0);
    region.scrollLeft = region.scrollWidth;
    const box = region.getBoundingClientRect();
    // The label is the first column, or the second when the first is only a rank number.
    const lead = region.querySelector('tbody tr > :first-child:not([colspan])');
    const ranked = /^(#?\d{1,4}\.?|🥇|🥈|🥉)?$/u.test((lead?.textContent ?? '').trim());
    const cell = ranked ? lead?.nextElementSibling : lead;
    const rect = cell?.getBoundingClientRect();
    const labelVisible = Boolean(rect && rect.width > 0 && rect.left >= box.left - 1 && rect.right <= box.right + 1);
    const last = [...lead.parentElement.cells].filter(c => c.offsetWidth > 0).at(-1)?.getBoundingClientRect();
    const answerVisible = Boolean(last && rect && last.left >= rect.right - 1 && last.right <= box.right + 1);
    return { label: (cell?.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40), tableWidth: region.scrollWidth, regionWidth: Math.round(box.width), labelVisible, answerVisible, cue };
  });

for (const route of ['/model-prices/', '/cheapest/']) {
  test(`${route} at 320px: pinned label does not obscure the last visible column`, async () => {
    const { context, page } = await phonePage(route, 320);
    try {
      const tables = await page.evaluate(measureWideTables);
      assert.ok(tables.length > 0);
      assert.deepEqual(tables.filter(t => !t.answerVisible || !t.labelVisible || !t.cue), []);
    } finally { await context.close(); }
  });
}

for (const route of ['/calculator/', '/model-prices/', '/cheapest/']) {
  test(`${route} at 390px: a wide table keeps its row label in view and says it scrolls`, async () => {
    const { context, page } = await phonePage(route);
    try {
      const tables = await page.evaluate(measureWideTables);
      assert.ok(tables.length > 0, 'expected at least one table wider than the screen');
      const lostLabel = tables.filter(table => !table.labelVisible).map(table => `"${table.label}" gone after scrolling a ${table.tableWidth}px table in a ${table.regionWidth}px region`);
      assert.deepEqual(lostLabel, [], 'row labels scroll out of view');
      assert.equal(tables.filter(table => !table.cue).length, 0, `${tables.filter(table => !table.cue).length} of ${tables.length} wide tables show no scroll cue`);
      const strayCues = await page.evaluate(() => [...document.querySelectorAll('.airh-table-scroll-hint')].filter(hint => !hint.nextElementSibling?.querySelector(':scope > table')).length);
      assert.equal(strayCues, 0, 'a scroll cue sits above something that is not a table');
    } finally {
      await context.close();
    }
  });
}

test('/model-prices/ at 390px: an in-page link lands its heading below the sticky header', async () => {
  const { context, page } = await phonePage('/model-prices/');
  try {
    const link = page.locator('main a[href^="#"]').first();
    const hash = await link.getAttribute('href');
    await link.click();
    await page.waitForTimeout(800);
    const result = await page.evaluate(id => {
      const target = document.getElementById(id).getBoundingClientRect();
      const header = document.querySelector('.airh-compact-topbar').getBoundingClientRect();
      return { targetTop: Math.round(target.top), headerBottom: Math.round(header.bottom) };
    }, hash.slice(1));
    assert.ok(result.targetTop >= result.headerBottom, `${hash} top is at ${result.targetTop}px, under the header, which ends at ${result.headerBottom}px`);
  } finally {
    await context.close();
  }
});

test('phone menu: Escape closes it and returns focus; a tap outside closes it without following a link', async () => {
  const { context, page } = await phonePage('/models/');
  try {
    const summary = page.locator('details.airh-compact-menu > summary');
    const isOpen = () => page.evaluate(() => document.querySelector('details.airh-compact-menu').open);
    await summary.click();
    assert.equal(await isOpen(), true, 'menu did not open');
    await page.keyboard.press('Escape');
    assert.equal(await isOpen(), false, 'Escape left the menu open');
    assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('details.airh-compact-menu > summary')), true, 'focus did not return to the Menu button');

    await summary.click();
    assert.equal(await isOpen(), true, 'menu did not reopen');
    const point = await page.evaluate(() => {
      const panel = document.querySelector('.airh-compact-menu-panel').getBoundingClientRect();
      // A point over a link in the page body, clear of the open panel.
      for (const link of document.querySelectorAll('main a[href]')) {
        const rect = link.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const inPanel = x >= panel.left && x <= panel.right && y >= panel.top && y <= panel.bottom;
        if (rect.width > 0 && !inPanel && y > 0 && y < innerHeight && document.elementFromPoint(x, y)?.closest('a') === link) return { x, y };
      }
      return panel.bottom < innerHeight - 20 ? { x: innerWidth / 2, y: innerHeight - 10 } : null;
    });
    assert.ok(point, 'no point outside the open menu panel to tap');
    const before = page.url();
    await page.touchscreen.tap(point.x, point.y);
    await page.waitForTimeout(500);
    assert.equal(page.url(), before, 'the tap outside followed a link behind the open menu');
    assert.equal(await isOpen(), false, 'a tap outside left the menu open');
  } finally {
    await context.close();
  }
});
