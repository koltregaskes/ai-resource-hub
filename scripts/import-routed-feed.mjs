import { readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { auditRoutedArticles, holdFields, ROUTED_FEED_FILE, ROUTED_FEED_SITE, selectRoutedArticles } from '../src/data/routed-news-input.mjs';

export function prepareRoutedFeed(input, previous, now = new Date()) {
  const generated = Date.parse(input?.generated);
  if (input?.site !== ROUTED_FEED_SITE || !Array.isArray(input.articles) || input.article_count !== input.articles.length ||
      !Number.isFinite(generated) || generated > now.getTime() || now.getTime() - generated >= 24 * 3_600_000) {
    throw new Error('Invalid or stale central AI Resource Hub news export.');
  }

  const previousTime = Date.parse(previous?.generated);
  if (Number.isFinite(previousTime) && generated < previousTime) {
    throw new Error('The central export predates the published snapshot.');
  }
  const latest = selectRoutedArticles(input.articles, generated);
  if (!latest.length || generated - Date.parse(latest[0].date) >= 24 * 3_600_000) {
    throw new Error('The central export supplied no recent AI stories.');
  }

  // Retain only previously accepted central stories. The preceding day can
  // still be frozen if a new export arrives before the edition closes.
  const carry = previous?.provenance === 'central-routed-export' ? previous.articles : [];
  const articles = selectRoutedArticles([...carry, ...latest], generated);
  return {
    site: ROUTED_FEED_SITE,
    generated: new Date(generated).toISOString(),
    provenance: 'central-routed-export',
    article_count: articles.length,
    // Bad rows are dropped above, so record them here or nothing later can hold for them.
    ...holdFields(auditRoutedArticles(input.articles, generated)),
    articles,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const source = process.argv[2];
    if (!source) throw new Error('Usage: node scripts/import-routed-feed.mjs /path/to/news-feed-latest.json');
    const output = resolve(ROUTED_FEED_FILE);
    let previous;
    try {
      previous = JSON.parse(readFileSync(output, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const feed = prepareRoutedFeed(JSON.parse(readFileSync(source, 'utf8')), previous);
    const temp = `${output}.${process.pid}.tmp`;
    try {
      writeFileSync(temp, `${JSON.stringify(feed, null, 2)}\n`);
      renameSync(temp, output);
    } finally {
      rmSync(temp, { force: true });
    }
    if (feed.unplaced) console.warn(`::warning::${feed.unplaced.length} row(s) can't be placed on a site; the daily edition is on hold.`);
    console.log(`Imported ${feed.article_count} central AI stories from ${feed.generated}.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
