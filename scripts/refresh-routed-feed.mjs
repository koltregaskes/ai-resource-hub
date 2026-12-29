import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { auditRoutedArticles, holdFields, ROUTED_FEED_FILE, ROUTED_FEED_SITE, selectRoutedArticles } from '../src/data/routed-news-input.mjs';

const MAX_CENTRAL_AGE_MS = 24 * 3_600_000;
const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT = 'Mozilla/5.0 (compatible; TheAIResourceHubBot/1.0; +https://theairesourcehub.com)';

const FEEDS = [
  { source: 'TechCrunch AI', url: 'https://techcrunch.com/category/artificial-intelligence/feed/', category: 'ai_tools' },
  { source: 'The Verge AI', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', category: 'ai_tools' },
  { source: 'MIT Technology Review AI', url: 'https://www.technologyreview.com/topic/artificial-intelligence/feed/', category: 'ai_research' },
  { source: 'Hugging Face Blog', url: 'https://huggingface.co/blog/feed.xml', category: 'ai_research' },
  { source: 'Ars Technica AI', url: 'https://feeds.arstechnica.com/arstechnica/technology-lab', category: 'ai_tools' },
  { source: 'OpenAI News', url: 'https://openai.com/news/rss.xml', category: 'ai_research' },
];

function decodeEntities(value) {
  return String(value || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#8217;/g, "'")
    .replace(/&#8216;/g, "'")
    .replace(/&#8220;/g, '"')
    .replace(/&#8221;/g, '"')
    .replace(/&#8211;/g, '-')
    .replace(/&#8212;/g, '-');
}

function stripHtml(value) {
  return decodeEntities(value)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tagText(block, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const match = re.exec(block);
  return match ? match[1] : '';
}

function atomLink(block) {
  const alt = /<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
  if (alt) return alt[1].trim();
  const anyHref = /<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
  if (anyHref) return anyHref[1].trim();
  return stripHtml(tagText(block, 'link'));
}

function parseFeedXml(xml, feed) {
  const items = [];
  const itemBlocks = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  const entryBlocks = xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) || [];
  const blocks = itemBlocks.length ? itemBlocks : entryBlocks;

  for (const block of blocks) {
    const title = stripHtml(tagText(block, 'title'));
    const url = decodeEntities(itemBlocks.length ? stripHtml(tagText(block, 'link')) : atomLink(block)).trim();
    const rawDate = stripHtml(tagText(block, 'pubDate') || tagText(block, 'published') || tagText(block, 'updated'));
    const rawSummary = tagText(block, 'description') || tagText(block, 'summary') || tagText(block, 'content');
    const summary = stripHtml(rawSummary).slice(0, 320);

    // A story with no link stays in, so the audit can hold the edition for it.
    if (!title || !rawDate) continue;
    const parsedDate = Date.parse(rawDate);
    if (!Number.isFinite(parsedDate)) continue;

    items.push({
      title,
      url,
      source: feed.source,
      summary,
      category: feed.category,
      tags: [],
      importance: 0.5,
      date: new Date(parsedDate).toISOString(),
    });
  }
  return items;
}

async function fetchFeed(feed) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(feed.url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const xml = await response.text();
    return parseFeedXml(xml, feed);
  } finally {
    clearTimeout(timer);
  }
}

export function shouldSkipForFreshCentralExport(previous, nowMs = Date.now()) {
  if (!previous || previous.provenance !== 'central-routed-export') return false;
  const generatedMs = Date.parse(previous.generated);
  return Number.isFinite(generatedMs) && generatedMs <= nowMs && (nowMs - generatedMs) < MAX_CENTRAL_AGE_MS;
}

async function main() {
  const outputPath = resolve(ROUTED_FEED_FILE);
  const nowMs = Date.now();
  let previous = null;
  try {
    previous = JSON.parse(readFileSync(outputPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  if (shouldSkipForFreshCentralExport(previous, nowMs)) {
    console.log(`refresh-routed-feed: central-routed-export is fresh (${previous.generated}); leaving untouched.`);
    return;
  }

  const collected = [];
  const results = await Promise.allSettled(FEEDS.map((feed) => fetchFeed(feed)));
  results.forEach((result, index) => {
    const name = FEEDS[index].source;
    if (result.status === 'fulfilled') {
      console.log(`refresh-routed-feed: ${name} returned ${result.value.length} item(s).`);
      collected.push(...result.value);
    } else {
      console.warn(`refresh-routed-feed: ${name} failed: ${result.reason?.message || result.reason}`);
    }
  });

  const carry = Array.isArray(previous?.articles) ? previous.articles : [];
  const articles = selectRoutedArticles([...carry, ...collected], nowMs);
  if (!articles.length || (nowMs - Date.parse(articles[0].date)) >= MAX_CENTRAL_AGE_MS) {
    throw new Error('refresh-routed-feed: no recent AI stories found from live feeds; leaving existing file unchanged.');
  }

  const payload = {
    site: ROUTED_FEED_SITE,
    generated: new Date(nowMs).toISOString(),
    provenance: 'automated-rss-fallback',
    article_count: articles.length,
    ...holdFields(auditRoutedArticles(collected, nowMs)),
    articles,
  };

  const tempPath = `${outputPath}.${process.pid}.tmp`;
  try {
    writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`);
    renameSync(tempPath, outputPath);
  } finally {
    rmSync(tempPath, { force: true });
  }
  if (payload.unplaced) console.warn(`::warning::${payload.unplaced.length} row(s) can't be placed on a site; the daily edition is on hold.`);
  console.log(`refresh-routed-feed: wrote ${payload.article_count} AI stories to ${ROUTED_FEED_FILE} (newest ${articles[0].date}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.message || error);
    process.exitCode = 1;
  });
}
