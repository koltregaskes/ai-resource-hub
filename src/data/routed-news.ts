/** The shared gatherer's routed feed, mapped to reader-facing news cards. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describeUnplaced } from '../../shared/edition-gate.mjs';
import { auditRoutedArticles, ROUTED_FEED_FILE, ROUTED_FEED_SITE, selectRoutedArticles } from './routed-news-input.mjs';
import { classifyNewsItem, getNewsCategory } from './news-categories';
import type { NewsItem } from './news-digests';

const dateOptions = { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' } as const;
const ukDay = new Intl.DateTimeFormat('en-CA', dateOptions);
const ukLabel = new Intl.DateTimeFormat('en-GB', { ...dateOptions, weekday: 'long', month: 'long' });

export function readRoutedNewsSnapshot(feedPath = resolve(ROUTED_FEED_FILE), now = new Date()) {
  let feed;
  try {
    feed = JSON.parse(readFileSync(feedPath, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }

  const generated = Date.parse(feed?.generated);
  if (feed?.site !== ROUTED_FEED_SITE || !Array.isArray(feed.articles) ||
      !Number.isFinite(generated) || generated > now.getTime()) {
    throw new Error('Invalid central AI Resource Hub news snapshot.');
  }

  // Rows the importer dropped, plus anything wrong in the stored file itself.
  const audit = auditRoutedArticles(feed.articles, generated);
  return {
    generated: new Date(generated).toISOString(),
    articles: selectRoutedArticles(feed.articles, generated),
    held: [...new Set<string>([...(feed.held ?? []), ...audit.held])],
    unplaced: [...(feed.unplaced ?? []), ...audit.unplaced],
  };
}

/** What the daily edition must wait for or leave out. */
export function loadRoutedHold(feedPath?: string, now?: Date): { hold: string[]; held: string[] } {
  const snapshot = readRoutedNewsSnapshot(feedPath, now);
  return { hold: describeUnplaced(snapshot?.unplaced ?? []), held: snapshot?.held ?? [] };
}

export function loadRoutedNewsCards(feedPath?: string, now?: Date): NewsItem[] {
  return (readRoutedNewsSnapshot(feedPath, now)?.articles ?? []).flatMap((article): NewsItem[] => {
    const classification = classifyNewsItem({
      title: article.title, summary: article.summary, sourceCategory: article.category, vocabulary: 'newsFeed',
    });
    if (!classification.category) return [];
    const timestamp = new Date(article.date);
    const date = ukDay.format(timestamp);
    return [{
      id: article.url,
      title: article.title,
      url: article.url,
      source: article.source,
      summary: article.summary,
      date,
      dateLabel: ukLabel.format(timestamp),
      category: getNewsCategory(classification.category).label,
      readerCategory: classification.category,
      readerTags: classification.tags,
      tags: article.tags,
      digestDate: date,
      publishedAt: article.date,
      importance_score: article.importance,
    }];
  });
}
