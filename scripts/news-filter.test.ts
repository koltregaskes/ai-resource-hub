import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import NewsFilter from '../src/components/NewsFilter';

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

test('explicit content exclusions still apply', () => {
  const html = renderNews([
    story({ tags: ['benchmark'] }),
    story({ id: 'story-2', title: 'Bitcoin market update', tags: ['benchmark'] }),
  ]);
  assert.match(html, /Showing 1 of 1 articles/);
  assert.match(html, /A useful AI tools story/);
  assert.doesNotMatch(html, /Bitcoin market update/);
});
