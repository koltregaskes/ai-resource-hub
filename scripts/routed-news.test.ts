import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepareRoutedFeed } from './import-routed-feed.mjs';
import { loadRoutedNewsCards } from '../src/data/routed-news';

const now = new Date('2026-07-01T00:00:00Z');
const generated = '2026-06-30T23:59:00Z';
const base = { source: 'Technology Desk', category: 'ai_tools', date: '2026-06-30T23:20:00Z', summary: 'Extra context mentions AI.' };
const article = (title: string, slug: string) => ({ ...base, title, url: `https://example.com/${slug}` });
const feed = (articles: ReturnType<typeof article>[], stamp = generated) => ({
  site: 'AI Resource Hub', generated: stamp, article_count: articles.length, articles,
});

test('keeps technical news even when topical routing admits unrelated articles from the same feed', () => {
  const selected = prepareRoutedFeed(feed([
    article('Brooklyn art space faces backlash after hosting Palantir holiday party', 'party'),
    article('Jensen Huang does not recall', 'recall'),
    article('XGIMI Elfin Flip 4K projector review', 'projector'),
    article('Huang discusses training and inference chips', 'ai-chips'),
    article('OpenAI and Anthropic release findings on model safety', 'safety'),
    article('Anthropic launches a coding agent', 'agent'),
    { ...article('AI agent update', 'unsafe'), url: 'javascript:alert(1)' },
    { ...article('AI agent update', 'future'), date: '2026-07-02T00:00:00Z' },
    { ...article('Anthropic launches a coding agent', 'agent'), url: 'https://example.com/agent#read' },
  ]), null, now);
  assert.deepEqual(selected.articles.map((item) => item.url), [
    'https://example.com/agent', 'https://example.com/ai-chips', 'https://example.com/safety',
  ]);
});

test('does not re-date old MIT News, evergreen product pages or moving release aliases', () => {
  const stories = [
    { ...article('AI chatbots in education', 'mit'), url: 'https://news.mit.edu/index%2Ephp/2026/ai-chatbots-0624' },
    { ...article('AI agents team up', 'mit-now'), url: 'https://news.mit.edu/2026/ai-agents-team-up-0630' },
    { ...article('Mistral Vibe: the coding agent', 'vibe'), url: 'https://mistral.ai/products/vibe/' },
    { ...article('AI coding agent nightly', 'nightly'), url: 'https://github.com/charmbracelet/crush/releases/tag/nightly' },
  ];
  const actual = prepareRoutedFeed(feed(stories), null, now);
  assert.deepEqual(actual.articles.map(({ title }) => title), ['AI agents team up']);
});

test('excludes GitHub nightly release tags and keeps named releases', () => {
  const github = (title: string, project: string, tag: string) => ({
    ...article(title, project),
    url: `https://github.com/${project}/releases/tag/${tag}`,
  });
  const stories = [
    github('Release v0.73.0-nightly.20261205.g8ba1fdb29', 'google-gemini/gemini-cli', 'v0.73.0-nightly.20261205.g8ba1fdb29'),
    github('Crush nightly', 'charmbracelet/crush', 'nightly'),
    github('Crush nightly 2026-06-30', 'charmbracelet/crush', 'nightly-2026-06-30'),
    github('Gemini CLI v0.73.0', 'google-gemini/gemini-cli', 'v0.73.0'),
    github('Crush v0.52.0-rc.1', 'charmbracelet/crush', 'v0.52.0-rc.1'),
  ];
  const result = prepareRoutedFeed(feed(stories), null, now);
  assert.deepEqual(result.articles.map(({ title }) => title), ['Crush v0.52.0-rc.1', 'Gemini CLI v0.73.0']);
});

test('refuses stale, backwards or empty publications and preserves central story dates', () => {
  const item = article('AI model inference costs fall', 'cost');
  const good = feed([item]);
  assert.throws(() => prepareRoutedFeed(good, null, new Date('2026-07-02T00:00:00Z')), /stale/);
  assert.throws(() => prepareRoutedFeed(good, { generated: now.toISOString() }, now), /predates/);
  assert.throws(() => prepareRoutedFeed(feed([]), null, now), /no recent AI stories/);

  const previous = prepareRoutedFeed(good, null, now);
  const next = feed([article('Anthropic publishes its AI evaluation', 'evaluation')], now.toISOString());
  const prepared = prepareRoutedFeed(next, previous, now);
  assert.equal(prepared.generated, now.toISOString());
  assert.equal(prepared.articles.find((story) => story.url === item.url)?.date, '2026-06-30T23:20:00.000Z');
  assert.deepEqual(prepareRoutedFeed(next, prepared, now), prepared);
});

test('public cards keep source time and group by the UK calendar across midnight', () => {
  const directory = mkdtempSync(join(tmpdir(), 'airh-routed-test-'));
  try {
    const file = join(directory, 'feed.json');
    writeFileSync(file, JSON.stringify(feed([article('AI model inference costs fall', 'cost')])));
    const [card] = loadRoutedNewsCards(file, now);
    assert.equal(card.date, '2026-07-01');
    assert.equal(card.publishedAt, '2026-06-30T23:20:00.000Z');
    assert.equal(card.readerCategory, 'tools');
  } finally {
    rmSync(directory, { recursive: true });
  }
});
