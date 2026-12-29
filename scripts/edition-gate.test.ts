/**
 * Regression tests for the three "don't send this edition" faults (hub #1497).
 * All stories are made up. Each named fault fails on the code before this change.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEditions, isArchivedDay } from '../src/data/newsletter-editions';
import { selectRoutedArticles } from '../src/data/routed-news-input.mjs';
import { prepareRoutedFeed } from './import-routed-feed.mjs';

const NOW = new Date('2027-03-04T09:00:00Z');
const story = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Made-up story ${id}`, url: `https://stories.example/${id}`, source: 'Sample Wire', summary: 'Sample text.',
  publishedAt: '2027-03-03T12:00:00.000Z', readerCategory: 'models', readerTags: [], importance_score: 1, ...extra,
}) as any;
const build = (stories: any[], archive = new Map()) => buildEditions({ stories, archive, now: NOW, editorialFor: () => null });
const ids = (stories: any[]) => build(stories).flatMap((edition) => [edition.lead, ...edition.stories]).map(({ id }) => id);

const feed = (articles: any[]) => ({ site: 'AI Resource Hub', generated: '2027-03-04T08:00:00Z', article_count: articles.length, articles });
const article = (slug: string, extra: Record<string, unknown> = {}) => ({
  title: `AI model sample ${slug}`, url: `https://stories.example/${slug}`, source: 'Sample Wire', summary: 'Sample text.',
  category: 'ai_models', tags: [], importance: 1, date: '2027-03-03T12:00:00.000Z', ...extra,
});
const imported = (articles: any[]) => prepareRoutedFeed(feed(articles), null, NOW) as any;

test('fault 1: a damaged copy of a story holds the whole edition', () => {
  assert.deepEqual(ids([story('kite'), story('lamp')]), ['kite', 'lamp'], 'control: a clean list makes an edition');
  assert.deepEqual(ids([story('kite'), story('lamp'), story('kite', { site: 'Al Resource Hub', readerCategory: 'tools' })]), [], 'misspelt site');
  assert.deepEqual(ids([story('kite'), story('lamp'), story('  ', { readerCategory: 'tools' })]), [], 'blank id');
});

test('fault 1: the importer keeps a record of rows it drops', () => {
  assert.equal(imported([article('kite')]).unplaced, undefined, 'control: a clean feed keeps its old shape');
  assert.deepEqual(imported([article('kite'), article('kite', { url: 'not a link', category: 'ai_tools' })]).unplaced,
    [{ row: 2, id: null, reason: 'missing or invalid id' }]);
  assert.equal(imported([article('kite'), article('kite', { site: 'Al Resource Hub' })]).unplaced[0].reason, 'unknown site');
  assert.deepEqual(imported([article('kite'), article('lamp'), article('lamp', { category: 'ai_tools' })]).held, ['https://stories.example/lamp']);
});

test('a frozen edition stays up while new ones are on hold', () => {
  const frozen = { version: 1, date: '2027-03-02', snapshotAt: NOW.toISOString(), totalAvailable: 1, stories: [{ ...story('old'), category: 'models', tags: [], importance: 1 }] };
  const editions = build([story('kite'), story(' ')], new Map([['2027-03-02', frozen as any]]));
  assert.deepEqual(editions.map(({ date }) => date), ['2027-03-02']);
});

test('fault 2: tied stories come out in code point order, whatever order they arrive in', () => {
  const tied = ['b', 'B', 'ä', 'z', '\u{1F600}', '\uFFFD'].map((id) => story(id));
  const expected = ['B', 'b', 'z', 'ä', '\uFFFD', '\u{1F600}'];
  assert.deepEqual(ids(tied), expected);
  assert.deepEqual(ids([...tied].reverse()), expected);
});

test('fault 2: feed order does not depend on the machine language', () => {
  const tied = ['a_z', 'a-b', 'a.c', 'B', 'a'].map((slug) => article(slug));
  const order = selectRoutedArticles(tied, Date.parse('2027-03-04T08:00:00Z')).map(({ url }: any) => url.split('/').at(-1));
  assert.deepEqual(order, ['B', 'a', 'a-b', 'a.c', 'a_z']);
});

test('fault 3: a list with a gap is rejected, not skipped over', () => {
  const kept = { ...story('kite'), category: 'models', tags: [], importance: 1 };
  const day = (stories: any[]) => ({ version: 1, date: '2027-03-03', snapshotAt: NOW.toISOString(), totalAvailable: 2, stories });
  assert.equal(isArchivedDay(day([kept])), true, 'control');
  assert.equal(isArchivedDay(day([kept, , kept])), false, 'archive');
  assert.deepEqual(ids([story('kite'), , story('lamp')]), [], 'live list holds instead of crashing');
  assert.deepEqual(imported([article('kite'), , article('lamp')]).unplaced, [{ row: 2, id: null, reason: 'gap in list' }]);
});

test('an old damaged row outside the three-day window cannot hold editions for ever', () => {
  assert.equal(imported([article('kite'), article('old', { url: '', date: '2027-02-01T00:00:00Z' })]).unplaced, undefined);
});
