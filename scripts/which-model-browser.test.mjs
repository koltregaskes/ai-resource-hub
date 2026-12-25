import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { chromium } from '@playwright/test';

const distRoot = path.resolve('dist');
const mimeByExt = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

async function withDistContext(viewport, fn) {
  const channel = process.env.PLAYWRIGHT_CHANNEL;
  const browser = await chromium.launch(channel ? { channel } : {});
  try {
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://theairesourcehub.com') {
        if (url.hostname === 'fonts.googleapis.com') {
          return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
        }
        return route.abort();
      }
      let target = path.resolve(distRoot, `.${decodeURIComponent(url.pathname)}`);
      if (!target.startsWith(distRoot + path.sep) && target !== distRoot) return route.abort();
      try {
        if ((await fs.stat(target)).isDirectory()) target = path.join(target, 'index.html');
        await route.fulfill({
          path: target,
          contentType: mimeByExt[path.extname(target)] || 'application/octet-stream',
        });
      } catch {
        await route.fulfill({ status: 404, body: 'Missing' });
      }
    });
    const page = await context.newPage();
    await fn(page);
    await context.close();
  } finally {
    await browser.close();
  }
}

test('at 390 px wide /which-model/ keeps "Scores from different tests do not compare" visible without overflow', async () => {
  await withDistContext({ width: 390, height: 844 }, async (page) => {
    await page.goto('https://theairesourcehub.com/which-model/', { waitUntil: 'networkidle' });
    const state = await page.evaluate(() => {
      const caution = document.querySelector('#router-results > .router-caution');
      const style = caution ? getComputedStyle(caution) : null;
      const box = caution?.getBoundingClientRect() ?? null;
      const firstRow = document.querySelector('.router-row');
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        exists: Boolean(caution),
        display: style?.display ?? null,
        visibility: style?.visibility ?? null,
        width: box?.width ?? 0,
        height: box?.height ?? 0,
        text: caution?.textContent?.trim() ?? '',
        firstRowBottom: firstRow?.getBoundingClientRect().bottom ?? 0,
      };
    });
    assert.equal(state.scrollWidth, 390);
    assert.equal(state.exists, true);
    assert.notEqual(state.display, 'none', '#router-results > .router-caution must not be display:none at 390 px');
    assert.equal(state.visibility, 'visible');
    assert.ok(state.width > 200 && state.height > 10, `expected visible bounding box, got ${state.width}x${state.height}`);
    assert.match(state.text, /Scores from different tests do not compare\./);
    assert.ok(state.firstRowBottom <= 844, `first ranked row bottom (${state.firstRowBottom}px) should stay on the 390x844 first screen`);
  });
});

test('deployed /which-model/ recomputes Old badges and leader warnings at display time past 90 days', async () => {
  await withDistContext({ width: 390, height: 844 }, async (page) => {
    await page.clock.install({ time: new Date('2027-04-15T00:00:00Z') });
    await page.goto('https://theairesourcehub.com/which-model/?task=reasoning', { waitUntil: 'networkidle' });
    const gpqa = await page.evaluate(() => {
      const section = [...document.querySelectorAll('.router-test')]
        .find((el) => el.getAttribute('aria-label') === 'GPQA Diamond');
      const rows = [...(section?.querySelectorAll('.router-row') ?? [])];
      const visible = (el) => Boolean(el) && !el.hidden && getComputedStyle(el).display !== 'none';
      const first = rows[0];
      const badge = first?.querySelector('.router-old');
      const warning = first?.querySelector('[data-old-warning], .router-warning');
      return {
        rowCount: rows.length,
        allRowsBadged: rows.length > 0 && rows.every((row) => visible(row.querySelector('.router-old'))),
        firstBadgeText: visible(badge) ? badge.textContent.trim() : null,
        firstWarningText: visible(warning) ? warning.textContent.trim() : null,
      };
    });
    assert.ok(gpqa.rowCount > 0);
    assert.equal(gpqa.allRowsBadged, true, 'every aged GPQA Diamond row must show an Old badge at display time');
    assert.match(gpqa.firstBadgeText ?? '', /^Old: [A-Z][a-z]{2,3} 2026$/);
    assert.match(gpqa.firstWarningText ?? '', /^This result is from [A-Z][a-z]{2,3} 2026\./);
  });
});
