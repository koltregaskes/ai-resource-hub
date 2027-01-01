import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import CategoryRanks from '../src/components/CategoryRanks';
import {
  ARENA_DATASET, ARENA_DATASET_URL, ARENA_LICENCE, checkArenaSnapshot, parseArenaBoard, type ArenaSnapshot,
} from '../src/data/arena-categories';
import { EPOCH_CATEGORIES, getEpochCategories, placeByScore } from '../src/data/category-ranks';
import { getAllModelIds } from '../src/db/pg-cache';
import { isBlockedSource } from '../src/data/source-policy';
import { ARENA_FILE, collectArena } from './scrapers/arena-categories';

const now = new Date('2026-12-29T12:00:00Z');
// Made-up rows in the shape the collector expects.
const row = (model_name: string, rank: number, over: Record<string, unknown> = {}) => ({
  model_name, rank, rating: 1300 - rank, category: 'overall', leaderboard_publish_date: '2026-12-28', ...over,
});
const sample = JSON.parse(readFileSync('scripts/fixtures/arena-categories.sample.json', 'utf8')) as ArenaSnapshot;

test('Arena keeps its own ranks, gaps included, and never fills in a missing category', () => {
  const [overall, coding] = parseArenaBoard('text', 'Text', [row('A', 1), row('C', 3), row('B', 2), row('A', 1, { category: 'coding' })]);
  assert.deepEqual(overall.results.map((r) => [r.model, r.rank]), [['A', 1], ['B', 2], ['C', 3]]);
  assert.equal(coding.label, 'Text: Coding');
  assert.deepEqual(coding.results.map((r) => r.model), ['A']);
  assert.deepEqual(parseArenaBoard('text', 'Text', [row('A', 1), row('C', 3)])[0].results.map((r) => r.rank), [1, 3]);
});

test('one board shows one publication date', () => {
  const [overall] = parseArenaBoard('text', 'Text', [row('Old', 1, { leaderboard_publish_date: '2026-12-01' }), row('New', 1)]);
  assert.deepEqual(overall.results.map((r) => [r.model, r.date]), [['New', '2026-12-28']]);
});

test('unreadable or changed Arena data stops the collector', () => {
  assert.throws(() => parseArenaBoard('text', 'Text', []), /no rows/);
  assert.throws(() => parseArenaBoard('text', 'Text', [{ model_name: 'A' }]), /missing columns/);
  for (const bad of [{ rank: null }, { rank: 0 }, { rank: 1.5 }, { rating: null }, { rating: 'high' }, { leaderboard_publish_date: 'soon' }]) {
    assert.throws(() => parseArenaBoard('text', 'Text', [row('A', 1), row('B', 2, bad)]), /unreadable/, JSON.stringify(bad));
  }
  assert.throws(() => parseArenaBoard('text', 'Text', [row('A', 1), row('A', 2)]), /listed twice/);
});

function fakeHub(licence: string, rows: Record<string, unknown>[], calls: string[] = []) {
  return async (url: string) => {
    calls.push(url);
    if (url.includes('/api/datasets/')) return { cardData: { license: licence }, gated: false };
    if (url.includes('/splits')) return { splits: [{ config: 'text', split: 'latest' }, { config: 'vision', split: 'full' }] };
    const offset = Number(new URL(url).searchParams.get('offset'));
    return { num_rows_total: rows.length, rows: rows.slice(offset, offset + 100).map((entry) => ({ row: entry })) };
  };
}

test('the collector reads Hugging Face only, takes every page and records licence, credit and date', async () => {
  const calls: string[] = [];
  const rows = Array.from({ length: 230 }, (_, index) => row(`M${index + 1}`, index + 1));
  const snapshot = await collectArena(fakeHub(ARENA_LICENCE, rows, calls), now);
  assert.equal(snapshot.categories.length, 1, 'a board that is not published is left out');
  assert.equal(snapshot.categories[0].results.length, 230);
  assert.equal(snapshot.retrievedAt, now.toISOString());
  for (const url of calls) assert.match(new URL(url).hostname, /(^|\.)huggingface\.co$/);
  assert.equal(calls.length, 5);
});

test('a changed licence stops the collector', async () => {
  for (const licence of ['cc-by-nc-4.0', 'other', undefined as never]) {
    await assert.rejects(collectArena(fakeHub(licence, [row('A', 1)]), now), /licence is now/);
  }
});

test('a made-up sample can never be published', () => {
  assert.throws(() => checkArenaSnapshot(sample), /must not be published/);
  assert.equal(checkArenaSnapshot(sample, true), sample);
  assert.throws(() => checkArenaSnapshot({ ...sample, synthetic: false }), /missing its dataset/);
  if (existsSync(ARENA_FILE)) checkArenaSnapshot(JSON.parse(readFileSync(ARENA_FILE, 'utf8')));
});

test('only the licensed dataset is exempt from the Arena block', () => {
  assert.equal(isBlockedSource(ARENA_DATASET_URL), false);
  for (const url of ['https://arena.ai/leaderboard', 'https://lmarena.ai/leaderboard', `${ARENA_DATASET_URL}-copy`, 'https://huggingface.co/datasets/lmarena-ai/other', 'https://huggingface.co/spaces/lmarena-ai/arena-leaderboard']) {
    assert.equal(isBlockedSource(url), true, url);
  }
  assert.equal(ARENA_DATASET_URL, `https://huggingface.co/datasets/${ARENA_DATASET}`);
});

test('equal scores share a place and the next place is skipped', () => {
  assert.deepEqual(placeByScore([{ score: 5 }, { score: 9 }, { score: 9 }, { score: 1 }]).map((r) => r.rank), [1, 1, 3, 4]);
});

test('every Epoch value has a rank, a source link and a date', () => {
  const categories = getEpochCategories();
  const withPage = new Set(getAllModelIds());
  assert.equal(categories.length, EPOCH_CATEGORIES.length);
  for (const { label, results } of categories) {
    assert.ok(results.length > 1, label);
    assert.equal(results[0].rank, 1, label);
    for (const r of results) {
      assert.match(r.sourceUrl, /^https:\/\/([a-z]+\.)?epoch\.ai\//, `${label} ${r.model}`);
      assert.ok(Number.isFinite(Date.parse(r.date)), `${label} ${r.model}`);
      assert.ok(r.modelId === null || withPage.has(r.modelId), `${r.model} links to a page that does not exist`);
    }
  }
});

test('a build never contains the made-up sample', { skip: !existsSync('dist/benchmarks/categories/index.html') }, () => {
  assert.doesNotMatch(readFileSync('dist/benchmarks/categories/index.html', 'utf8'), /Sample model|made-up-sample/);
});

test('a missing category is shown as Unknown, not zero or last', () => {
  const result = (model: string, rank: number) => ({ model, modelId: null, rank, score: 90 - rank, sourceUrl: 'https://epoch.ai/x', date: '2026-12-01', detail: null });
  const html = renderToStaticMarkup(createElement(CategoryRanks, {
    epoch: [{ id: 'c', label: 'Coding', test: 'T', results: [result('A', 1), result('B', 2)] }, { id: 's', label: 'Science', test: 'T', results: [result('A', 1)] }],
    arenaUrl: null, modelsBase: '/models/',
  }));
  const b = html.slice(html.indexOf('>B</h2>'));
  assert.match(b, /Coding<\/dt>.*2 of 2.*Science<\/dt><dd[^>]*>Unknown<\/dd>/);
});
