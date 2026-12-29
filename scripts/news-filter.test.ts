import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import NewsFilter, { inLastDay } from '../src/components/NewsFilter';

function localDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

interface TestStory {
  id: string;
  title: string;
  url: string;
  source: string;
  summary: string;
  date: string;
  dateLabel: string;
  category: string;
  readerCategory: string;
  tags: string[];
  digestDate: string;
  publishedAt?: string;
}

function story(overrides: Partial<TestStory> = {}): TestStory {
  const date = localDate();
  return {
    id: 'story-1',
    title: 'A useful AI tools story',
    url: 'https://example.com/story',
    source: 'Example source',
    summary: 'A summary of the story.',
    date,
    dateLabel: date,
    category: 'Tools',
    readerCategory: 'tools',
    tags: [],
    digestDate: date,
    ...overrides,
  };
}

function renderNews(news: TestStory[]): string {
  return renderToStaticMarkup(createElement(NewsFilter, { news, baseUrl: '/' }));
}

test('a received story without tags renders instead of an empty news page', () => {
  const html = renderNews([story()]);
  assert.match(html, /Showing 1 of 1 articles/);
  assert.match(html, /A useful AI tools story/);
  assert.match(html, /airh-news-story /);
  assert.doesNotMatch(html, /No articles found/);
});

test('an unknown reader category never hides a story', () => {
  const html = renderNews([story({ category: 'Unmapped', readerCategory: 'not-a-category' })]);
  assert.match(html, /Showing 1 of 1 articles/);
  assert.match(html, /A useful AI tools story/);
  assert.doesNotMatch(html, /No articles found/);
});

test('topic controls appear only when stories carry real topics', () => {
  assert.doesNotMatch(renderNews([story()]), />Topics<\/h3>/);
  assert.match(renderNews([story({ tags: ['benchmark'] })]), />Topics<\/h3>/);
});

test('Last 24h means the last 24 hours, not since yesterday', () => {
  const now = Date.parse('2026-12-29T18:00:00Z');
  assert.ok(inLastDay(story({ publishedAt: '2026-12-28T18:00:00Z' }), now));
  assert.ok(!inLastDay(story({ publishedAt: '2026-12-28T17:59:59Z' }), now));
  assert.ok(!inLastDay(story(), now));
  assert.ok(!inLastDay(story({ publishedAt: '2026-12-29T12:00:00' }), now));
  assert.ok(!inLastDay(story({ publishedAt: '2026-12-29' }), now));
  assert.ok(inLastDay(story({ publishedAt: '2026-12-29T07:00:00-07:00' }), now));
  assert.ok(!inLastDay(story({ publishedAt: '2026-12T12:00:00Z' }), now));
  assert.ok(!inLastDay(story({ publishedAt: '2026-13-01T12:00:00Z' }), now));
  assert.ok(!inLastDay(story({ publishedAt: '2026-02-30T12:00:00Z' }), Date.parse('2026-03-02T18:00:00Z')));
  assert.ok(!inLastDay(story({ publishedAt: '2026-12-29T18:00:01Z' }), now));
});

test('the Last 24h list itself uses publication time', () => {
  const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const html = renderToStaticMarkup(createElement(NewsFilter, {
    baseUrl: '/',
    initialDateRange: '24h',
    news: [
      story({ publishedAt: ago(1) }),
      story({ id: 'story-2', title: 'Yesterday but too old', publishedAt: ago(25) }),
    ],
  })).replaceAll('<!-- -->', '');
  assert.match(html, /Showing 1 of 2 articles/);
  assert.doesNotMatch(html, /Yesterday but too old/);
});

test('explicit content exclusions still apply', () => {
  const html = renderNews([
    story({ tags: ['benchmark'] }),
    story({ id: 'story-2', title: 'Bitcoin market update', tags: ['benchmark'] }),
  ]);
  assert.match(html, /Showing 1 of 1 articles/);
  assert.match(html, /A useful AI tools story/);
  assert.doesNotMatch(html, /Bitcoin market update/);
});
