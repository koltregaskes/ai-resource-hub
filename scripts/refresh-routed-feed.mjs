/* eslint-disable no-console */
/**
 * Writes the public AI Resource Hub news feed.
 *
 * A fresh central Mac export is left untouched. When that export is stale or
 * missing, this script fetches the shared gatherer catalogue (sources.json)
 * and applies the hub site filter. It does not fall back to a hardcoded RSS
 * list. Articles are the entries those catalogue sources return.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ROUTED_FEED_FILE, ROUTED_FEED_SITE, selectRoutedArticles } from '../src/data/routed-news-input.mjs';

const SITE_SLUG = 'ai-resource-hub';
const CATALOGUE_PROVENANCE = 'shared-gatherer-catalogue';
const MAX_CENTRAL_AGE_MS = 24 * 3_600_000;
const FETCH_TIMEOUT_MS = 20_000;
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PIPELINE_DIR = path.join(REPO_ROOT, 'shared', 'website-tools', 'pipelines', 'news');
const OUTPUT_PATH = path.resolve(REPO_ROOT, ROUTED_FEED_FILE);
const USER_AGENTS = [
  'Mozilla/5.0 (compatible; TheAIResourceHubBot/1.0; +https://theairesourcehub.com)',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
];
const FETCH_HEADERS = {
  accept: 'text/html,application/xhtml+xml,application/xml,application/rss+xml,application/json;q=0.9,*/*;q=0.8',
  'accept-language': 'en-US,en;q=0.9',
};
const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};
const ARXIV_API = 'https://export.arxiv.org/api/query';
const ARXIV_HOSTS = new Set(['arxiv.org', 'rss.arxiv.org', 'export.arxiv.org']);
// Meta AI listing cards keep the date in these classes. Stack Scout reads the same markup.
const HTML_DATE_RULES = {
  'meta-ai-blog': {
    htmlCardClasses: ['_amda', '_amc_'],
    htmlDateClasses: ['_amdj', '_amun'],
  },
};

function cleanText(value) {
  return String(value || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity) => {
      const lower = entity.toLowerCase();
      if (lower.startsWith('#x')) {
        const code = Number.parseInt(lower.slice(2), 16);
        return Number.isNaN(code) ? match : String.fromCodePoint(code);
      }
      if (lower.startsWith('#')) {
        const code = Number.parseInt(lower.slice(1), 10);
        return Number.isNaN(code) ? match : String.fromCodePoint(code);
      }
      const named = {
        amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"',
        rsquo: '\u2019', lsquo: '\u2018', rdquo: '\u201d', ldquo: '\u201c',
        mdash: '\u2014', ndash: '\u2013', hellip: '\u2026',
      };
      return named[lower] ?? match;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function isoFromValue(value) {
  const text = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}|$)/.test(text)) return '';
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
}

function humanDate(value) {
  const match = /^([A-Za-z]{3,9})\s+(\d{1,2}),\s+(\d{4})$/.exec(String(value || '').trim());
  if (!match) return '';
  const month = MONTHS[match[1].slice(0, 3).toLowerCase()];
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month == null || day < 1 || day > 31) return '';
  return new Date(Date.UTC(year, month, day)).toISOString();
}

function parseTimestamp(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const iso = isoFromValue(text);
  if (iso) return iso;
  const human = humanDate(text);
  if (human) return human;
  if (/^[A-Za-z]{3},\s+\d{1,2}\s+[A-Za-z]{3}\s+\d{4}\b/.test(text)) {
    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return '';
}

function readTag(block, name) {
  const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return match ? match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : '';
}

function readLink(block) {
  const text = cleanText(readTag(block, 'link'));
  if (/^https?:\/\//i.test(text)) return text;
  let fallback = '';
  for (const link of block.matchAll(/<link\b([^>]*?)\/?>/gi)) {
    const href = (/href=["']([^"']+)["']/i.exec(link[1])?.[1] || '').replace(/&amp;/gi, '&');
    if (!href) continue;
    const rel = /rel=["']([^"']+)["']/i.exec(link[1])?.[1] || 'alternate';
    if (rel === 'alternate') return href;
    if (!fallback) fallback = href;
  }
  const guid = cleanText(readTag(block, 'guid') || readTag(block, 'id'));
  return /^https?:\/\//i.test(guid) ? guid : fallback;
}

export function parseRss(xml, source) {
  if (!/<(rss|feed|channel)\b/i.test(xml)) {
    throw new Error('response was not an RSS or Atom feed');
  }
  const entries = [];
  for (const match of xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const block = match[2];
    const title = cleanText(readTag(block, 'title'));
    const url = readLink(block);
    const date = parseTimestamp(
      readTag(block, 'pubDate')
      || readTag(block, 'dc:date')
      || readTag(block, 'published')
      || readTag(block, 'updated'),
    );
    const summary = cleanText(
      readTag(block, 'description') || readTag(block, 'summary') || readTag(block, 'content'),
    );
    if (isArxivReplacement(url, summary)) continue;
    if (title && /^https?:\/\//i.test(url)) entries.push({ title, url, date, summary });
  }
  return capEntries(entries, source.maxItems, source.url);
}

function isArxivUrl(url) {
  try {
    const hostname = new URL(url).hostname;
    return hostname === 'arxiv.org' || hostname.endsWith('.arxiv.org');
  } catch {
    return false;
  }
}

function isArxivReplacement(url, summary) {
  return isArxivUrl(url) && /\bAnnounce Type:\s*replace(?:-cross)?\b/i.test(summary);
}

function tagBoundary(lower, start, tagName) {
  const next = lower[start + 1 + tagName.length];
  return next === undefined || /[\s>/]/.test(next);
}

function elementEnd(lower, start, tagName) {
  const open = `<${tagName}`;
  const close = `</${tagName}>`;
  let depth = 0;
  let cursor = start;
  while (cursor < lower.length) {
    const nextOpen = lower.indexOf(open, cursor);
    const nextClose = lower.indexOf(close, cursor);
    if (nextClose === -1) return -1;
    if (nextOpen !== -1 && nextOpen < nextClose && tagBoundary(lower, nextOpen, tagName)) {
      depth += 1;
      cursor = nextOpen + open.length;
      continue;
    }
    depth -= 1;
    if (depth === 0) return nextClose;
    cursor = nextClose + close.length;
  }
  return -1;
}

function enclosingSlice(html, index, tagName) {
  const lower = html.toLowerCase();
  const open = `<${tagName}`;
  let cursor = index;
  while (cursor > 0) {
    const start = lower.lastIndexOf(open, cursor - 1);
    if (start === -1) return '';
    if (!tagBoundary(lower, start, tagName)) {
      cursor = start;
      continue;
    }
    const end = elementEnd(lower, start, tagName);
    if (end === -1) return '';
    if (end < index) {
      cursor = start;
      continue;
    }
    return html.slice(start, end);
  }
  return '';
}

function isCardClass(value) {
  return String(value || '').toLowerCase().split(/\s+/).some((token) => (
    token === 'card' || token === 'post' || token === 'story' || token === 'entry'
    || token.endsWith('-card') || token.endsWith('-post') || token.endsWith('-story') || token.endsWith('-entry')
  ));
}

function enclosingClassCard(html, index, matchesClass = isCardClass) {
  const lower = html.toLowerCase();
  const pattern = /<([a-z0-9]+)\b[^>]*\bclass\s*=\s*["']([^"']*)["'][^>]*>/gi;
  let best = '';
  for (const match of html.matchAll(pattern)) {
    const start = match.index ?? -1;
    if (start === -1 || start >= index || !matchesClass(match[2])) continue;
    const end = elementEnd(lower, start, match[1].toLowerCase());
    if (end === -1 || end < index) continue;
    const slice = html.slice(start, end);
    if (!best || slice.length < best.length) best = slice;
  }
  return best;
}

function withHtmlDateRules(source) {
  const rules = HTML_DATE_RULES[source?.id];
  return rules ? { ...source, ...rules } : source;
}

function dateInConfiguredCard(html, index, source) {
  const cardClasses = source.htmlCardClasses || [];
  const dateClasses = source.htmlDateClasses || [];
  if (!cardClasses.length || !dateClasses.length) return '';
  const card = enclosingClassCard(html, index, (classes) => (
    classes.split(/\s+/).some((name) => cardClasses.includes(name))
  ));
  if (!card) return '';
  const fields = card.matchAll(/<div\b[^>]*\bclass=["']([^"']+)["'][^>]*>([^<>]*)<\/div>/gi);
  for (const [, classes, value] of fields) {
    if (!classes.split(/\s+/).some((name) => dateClasses.includes(name))) continue;
    const date = parseTimestamp(cleanText(value));
    if (date) return date;
  }
  return '';
}

function dateFromScope(scope) {
  const stamped = scope.match(/\b(?:datetime|dateTime)=["']([^"']+)["']/);
  if (stamped) {
    const iso = parseTimestamp(stamped[1]);
    if (iso) return iso;
  }
  const human = scope.match(/<time\b[^>]*>\s*([A-Za-z]{3,9}\s+\d{1,2},\s+\d{4})\s*<\/time>/);
  return human ? humanDate(human[1]) : '';
}

function nextTag(lower, tagName, from) {
  const open = `<${tagName}`;
  let cursor = from;
  while (cursor < lower.length) {
    const start = lower.indexOf(open, cursor);
    if (start === -1) return -1;
    if (tagBoundary(lower, start, tagName)) return start;
    cursor = start + open.length;
  }
  return -1;
}

function dateInCard(html, index) {
  const regions = ['article', 'li'].map((tag) => enclosingSlice(html, index, tag)).filter(Boolean);
  const card = enclosingClassCard(html, index);
  if (card) regions.push(card);
  if (regions.length > 0) {
    regions.sort((left, right) => left.length - right.length);
    for (const region of regions) {
      const date = dateFromScope(region);
      if (date) return date;
    }
    return '';
  }
  const lower = html.toLowerCase();
  const bounds = [index + 4000];
  const nextArticle = nextTag(lower, 'article', index + 1);
  const nextItem = nextTag(lower, 'li', index + 1);
  if (nextArticle !== -1) bounds.push(nextArticle);
  if (nextItem !== -1) bounds.push(nextItem);
  return dateFromScope(html.slice(index, Math.min(...bounds)));
}

function dateNearSlug(html, href) {
  let slug = '';
  try {
    slug = new URL(href).pathname.split('/').filter(Boolean).pop() || '';
  } catch {
    return '';
  }
  if (slug.length < 4) return '';
  let index = 0;
  while ((index = html.indexOf(slug, index)) !== -1) {
    const created = html.slice(index, index + 1200).match(/createdAt\\?":\\?"([^"\\]+)/);
    if (created) {
      const iso = isoFromValue(created[1]);
      if (iso) return iso;
    }
    index += slug.length;
  }
  return '';
}

export function parseHtml(html, source) {
  if (!/<html\b|<a\b/i.test(html)) {
    throw new Error('response was not an HTML listing');
  }
  let pattern;
  try {
    pattern = new RegExp(source.articleLinkPattern || '$^');
  } catch (error) {
    throw new Error(`article link pattern is invalid (${error.message})`);
  }
  const found = new Map();
  const anchors = html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi);
  for (const anchor of anchors) {
    let href = '';
    try {
      href = new URL(anchor[1].replace(/&amp;/gi, '&'), source.url).toString().split('#')[0];
    } catch {
      continue;
    }
    if (!pattern.test(href)) continue;
    const title = cleanText(anchor[2]);
    const current = found.get(href);
    if (current && title.length <= current.title.length) continue;
    const date = source.htmlDateClasses
      ? dateInConfiguredCard(html, anchor.index, source)
      : dateInCard(html, anchor.index) || dateNearSlug(html, href);
    const summaryMatch = html.slice(anchor.index, anchor.index + 2500).match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
    found.set(href, {
      title: title.length >= (current?.title.length || 0) ? title : current.title,
      url: href,
      date: date || current?.date || '',
      summary: cleanText(summaryMatch?.[1] || ''),
    });
  }
  const entries = [...found.values()].filter((entry) => entry.title && entry.title.length >= 8);
  return capEntries(entries, source.maxItems);
}

export function parseHuggingNews(body, source) {
  let data;
  try {
    data = JSON.parse(body);
  } catch (error) {
    throw new Error(`response was not JSON (${error.message})`);
  }
  const groups = data?.dayGroups;
  if (!Array.isArray(groups) && !Array.isArray(data?.stories)) {
    throw new Error('response did not include stories');
  }
  const stories = Array.isArray(groups)
    ? groups.flatMap((group) => group?.stories || [])
    : data.stories;
  const entries = stories.map((story) => ({
    title: cleanText(story?.title),
    url: story?.url || (story?.slug ? `https://huggingnews.com/ai/${story.slug}` : ''),
    date: parseTimestamp(story?.publishedAt || story?.date || ''),
    summary: cleanText(story?.summary || story?.description || ''),
  })).filter((entry) => entry.title && /^https?:\/\//i.test(entry.url));
  return capEntries(entries, source.maxItems);
}

function capEntries(entries, maxItems, sourceUrl = '') {
  const dated = entries.filter((entry) => entry.date);
  const arxiv = isArxivUrl(sourceUrl) || dated.some((entry) => isArxivUrl(entry.url));
  dated.sort((left, right) => {
    const byDate = right.date.localeCompare(left.date);
    if (byDate) return byDate;
    return arxiv ? right.url.localeCompare(left.url) : left.url.localeCompare(right.url);
  });
  const limit = Number(maxItems) > 0 ? Number(maxItems) : 40;
  return dated.slice(0, limit);
}

export function loadPipeline(pipelineDir) {
  const filtersPath = path.join(pipelineDir, 'site-filters.json');
  const sourcesPath = path.join(pipelineDir, 'config', 'sources.json');
  let filters;
  let sourcesDoc;
  try {
    filters = JSON.parse(fs.readFileSync(filtersPath, 'utf8'));
    sourcesDoc = JSON.parse(fs.readFileSync(sourcesPath, 'utf8'));
  } catch (error) {
    throw new Error(`News pipeline config could not be read from ${pipelineDir}: ${error.message}`);
  }
  if (!filters?.sites || !Array.isArray(sourcesDoc?.sources)) {
    throw new Error(`News pipeline config at ${pipelineDir} is missing sites or sources.`);
  }
  return { filters, sources: sourcesDoc.sources };
}

export function applySiteFilter(items, siteFilter, now) {
  const include = new Set(siteFilter.include_tags || []);
  const exclude = new Set(siteFilter.exclude_tags || []);
  const minImportance = Number(siteFilter.min_importance_score ?? 0);
  const maxArticles = Number(siteFilter.max_articles_per_run ?? 15);
  const futureLimit = new Date(now).getTime() + 5 * 60 * 1000;
  const matched = [];
  const seen = new Set();
  for (const item of items) {
    if (!item?.title || !item?.url || !item?.date || seen.has(item.url)) continue;
    const published = new Date(item.date).getTime();
    if (!Number.isFinite(published) || published > futureLimit) continue;
    const tags = Array.isArray(item.tags) ? item.tags : [];
    const importance = Number(item.importance);
    if (!Number.isFinite(importance) || importance < minImportance) continue;
    if (tags.some((tag) => exclude.has(tag))) continue;
    if (include.size > 0 && !tags.some((tag) => include.has(tag))) continue;
    seen.add(item.url);
    matched.push({
      ...item,
      matching_tags: (siteFilter.include_tags || []).filter((tag) => tags.includes(tag)),
    });
  }
  matched.sort((left, right) => right.date.localeCompare(left.date) || left.url.localeCompare(right.url));
  return matched.slice(0, Number.isFinite(maxArticles) && maxArticles > 0 ? maxArticles : matched.length);
}

function keywordTags(text, tagKeywords) {
  const haystack = String(text || '').toLowerCase();
  const tags = [];
  for (const [tag, words] of Object.entries(tagKeywords || {})) {
    if (!Array.isArray(words)) continue;
    if (words.some((word) => haystack.includes(String(word || '').toLowerCase()))) tags.push(tag);
  }
  return tags;
}

function tagEntries(entries, source, importance, tagKeywords) {
  return entries.map((entry) => {
    const tags = [...new Set([
      ...(source.tags || []),
      ...keywordTags(`${entry.title} ${entry.summary || ''}`, tagKeywords),
    ])];
    return {
      title: entry.title,
      url: entry.url,
      source: source.name,
      tags,
      importance,
      date: entry.date,
      summary: (entry.summary || entry.title).slice(0, 700),
      category: source.categories?.[0] || source.section || '',
    };
  });
}

function sourceServesHub(source) {
  const sites = Array.isArray(source?.sites) ? source.sites : ['all'];
  return sites.includes('all') || sites.includes(SITE_SLUG);
}

async function fetchDocument(url, fetchImpl, retries) {
  let lastError = 'fetch failed';
  const attempts = Math.max(1, retries);
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    for (const userAgent of USER_AGENTS) {
      try {
        const response = await fetchImpl(url, {
          redirect: 'follow',
          headers: { ...FETCH_HEADERS, 'user-agent': userAgent },
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        const text = await response.text();
        if (response.ok) return { text, url: response.url || url };
        lastError = `HTTP ${response.status}`;
        if (!RETRY_STATUSES.has(response.status) && response.status !== 400) {
          // Try the fallback User-Agent before treating the status as final.
          continue;
        }
      } catch (error) {
        lastError = error?.message || lastError;
      }
    }
    if (/^HTTP (?:401|403|404|406|410)$/.test(lastError)) break;
    if (attempt < attempts) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
  throw new Error(lastError);
}

async function fetchText(url, fetchImpl, retries) {
  return (await fetchDocument(url, fetchImpl, retries)).text;
}

function readAttr(tag, name) {
  const quoted = new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag);
  if (quoted) return quoted[1];
  const bare = new RegExp(`\\b${name}\\s*=\\s*([^\\s>]+)`, 'i').exec(tag);
  return bare ? bare[1].replace(/\/$/, '') : '';
}

function advertisedFeedUrls(html, pageUrl) {
  const found = [];
  const seen = new Set();
  const add = (href) => {
    if (!href) return;
    try {
      const decoded = href.replace(/&amp;/gi, '&');
      const parsed = new URL(decoded, pageUrl);
      const listing = new URL(pageUrl);
      if (parsed.protocol !== 'https:' || seen.has(parsed.href)) return;
      if (parsed.hostname !== listing.hostname) return;
      seen.add(parsed.href);
      found.push(parsed.href);
    } catch {
      // Ignore a malformed alternate link and keep the catalogue listing.
    }
  };
  for (const tag of html.matchAll(/<link\b[^>]*>/gi)) {
    const rel = readAttr(tag[0], 'rel');
    const type = readAttr(tag[0], 'type');
    const href = readAttr(tag[0], 'href');
    if (!/alternate/i.test(rel)) continue;
    if (!/(rss|atom)\+xml/i.test(type) && !/(?:rss|atom|feed)/i.test(href)) continue;
    add(href);
  }
  for (const anchor of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi)) {
    if (/(?:\/feed\/?|\/rss(?:\/|\.|$)|rss\.xml|atom\.xml)/i.test(anchor[1])) add(anchor[1]);
  }
  let listingPath = '';
  try {
    listingPath = new URL(pageUrl).pathname.toLowerCase();
  } catch {
    listingPath = '';
  }
  const tokens = listingPath.split('/').filter((token) => token && token !== 'blog' && token !== 'rss');
  return found.sort((left, right) => feedScore(right, tokens) - feedScore(left, tokens)).slice(0, 3);
}

function feedScore(url, tokens) {
  let pathName = '';
  try {
    pathName = new URL(url).pathname.toLowerCase();
  } catch {
    return 0;
  }
  return tokens.reduce((score, token) => score + (pathName.includes(token) ? 1 : 0), 0);
}

function arxivCategory(sourceUrl) {
  try {
    const parsed = new URL(sourceUrl);
    if (!ARXIV_HOSTS.has(parsed.hostname)) return '';
    return /^\/rss\/([a-z-]+(?:\.[a-z-]+)?)\/?$/i.exec(parsed.pathname)?.[1] || '';
  } catch {
    return '';
  }
}

function arxivRssUrl(category) {
  return `https://rss.arxiv.org/rss/${category}`;
}

function arxivApiUrl(category, maxItems) {
  const api = new URL(ARXIV_API);
  api.search = new URLSearchParams({
    search_query: `cat:${category}`,
    max_results: String(Math.min(Number(maxItems) > 0 ? Number(maxItems) : 40, 100)),
    sortBy: 'submittedDate',
    sortOrder: 'descending',
  });
  return api.href;
}

async function recoverEmptyArxiv(source, fetchImpl, retries) {
  const category = arxivCategory(source.url);
  if (!category) return [];
  const rssUrl = arxivRssUrl(category);
  if (rssUrl !== source.url) {
    try {
      const entries = parseRss(await fetchText(rssUrl, fetchImpl, retries), { ...source, url: rssUrl });
      if (entries.length) return entries;
    } catch (error) {
      console.warn(`refresh-routed-feed: ${source.id} category RSS recovery failed: ${error.message}`);
    }
  }
  try {
    return parseRss(await fetchText(arxivApiUrl(category, source.maxItems), fetchImpl, retries), source);
  } catch (error) {
    console.warn(`refresh-routed-feed: ${source.id} arXiv API recovery failed: ${error.message}`);
    return [];
  }
}

async function recoverHtmlFromAdvertisedFeed(html, source, listingUrl, fetchImpl, retries) {
  for (const feedUrl of advertisedFeedUrls(html, listingUrl || source.url)) {
    try {
      const entries = parseRss(await fetchText(feedUrl, fetchImpl, retries), source);
      if (entries.length) {
        console.log(`refresh-routed-feed: ${source.id} listing had no dated items; read ${entries.length} from ${feedUrl}.`);
        return entries;
      }
    } catch (error) {
      console.warn(`refresh-routed-feed: ${source.id} advertised feed ${feedUrl} failed: ${error.message}`);
    }
  }
  return [];
}

async function fetchSource(source, fetchImpl, retries) {
  if (!source?.url) throw new Error('source URL is missing');
  const page = await fetchDocument(source.url, fetchImpl, retries);
  const body = page.text;
  if (source.adapter === 'rss') {
    const entries = parseRss(body, source);
    if (entries.length) return entries;
    return recoverEmptyArxiv(source, fetchImpl, retries);
  }
  if (source.adapter === 'html') {
    const datedSource = withHtmlDateRules(source);
    const entries = parseHtml(body, datedSource);
    if (entries.length) return entries;
    return recoverHtmlFromAdvertisedFeed(body, source, page.url, fetchImpl, retries);
  }
  if (source.adapter === 'huggingnews') return parseHuggingNews(body, source);
  throw new Error(`unsupported adapter ${source.adapter || 'missing'}`);
}

function buildFeedDocument(articles, now) {
  return {
    site: ROUTED_FEED_SITE,
    generated: new Date(now).toISOString(),
    provenance: CATALOGUE_PROVENANCE,
    article_count: articles.length,
    articles: articles.map((article) => ({
      title: article.title,
      url: article.url,
      source: article.source,
      summary: article.summary,
      category: article.category,
      tags: article.tags,
      importance: article.importance,
      date: article.date,
    })),
  };
}

export function shouldSkipForFreshCentralExport(previous, nowMs = Date.now()) {
  if (!previous || previous.provenance !== 'central-routed-export') return false;
  const generatedMs = Date.parse(previous.generated);
  return Number.isFinite(generatedMs) && generatedMs <= nowMs && (nowMs - generatedMs) < MAX_CENTRAL_AGE_MS;
}

function readPrevious(outputPath) {
  try {
    return JSON.parse(fs.readFileSync(outputPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function writeFeed(outputPath, payload) {
  const tempPath = `${outputPath}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(tempPath, `${JSON.stringify(payload, null, 2)}\n`);
    fs.renameSync(tempPath, outputPath);
  } finally {
    fs.rmSync(tempPath, { force: true });
  }
}

export async function refreshRoutedFeed({
  pipelineDir = DEFAULT_PIPELINE_DIR,
  siteSlug = SITE_SLUG,
  outputPath = OUTPUT_PATH,
  fetchImpl = globalThis.fetch,
  now = new Date(),
  write = true,
  retries = 3,
} = {}) {
  const previous = readPrevious(outputPath);
  const nowMs = new Date(now).getTime();
  if (shouldSkipForFreshCentralExport(previous, nowMs)) {
    console.log(`refresh-routed-feed: central-routed-export is fresh (${previous.generated}); leaving untouched.`);
    return { wrote: false, skipped: true, failures: [], feed: previous, requestedUrls: [] };
  }

  const { filters, sources } = loadPipeline(pipelineDir);
  const siteFilter = filters.sites[siteSlug];
  if (!siteFilter?.name) throw new Error(`Site filter ${siteSlug} is missing from site-filters.json.`);
  const hubSources = sources.filter(sourceServesHub);
  if (!hubSources.length) throw new Error('Shared gatherer catalogue has no AI Resource Hub sources.');

  const failures = [];
  const tagged = [];
  const requestedUrls = [];
  const results = await Promise.allSettled(hubSources.map(async (source) => {
    requestedUrls.push(source.url);
    const entries = await fetchSource(source, fetchImpl, retries);
    return { source, entries };
  }));
  results.forEach((result, index) => {
    const source = hubSources[index];
    if (result.status === 'fulfilled') {
      tagged.push(...tagEntries(
        result.value.entries,
        source,
        Number(siteFilter.min_importance_score ?? 0),
        filters.tag_keywords,
      ));
      console.log(`refresh-routed-feed: ${source.id} returned ${result.value.entries.length} dated item(s).`);
    } else {
      const message = `${source.id} (${source.name || source.id}) could not be fetched: ${result.reason?.message || result.reason}`;
      failures.push(message);
      console.warn(`refresh-routed-feed: ${message}`);
    }
  });

  if (failures.length >= Math.ceil(hubSources.length / 2)) {
    return { wrote: false, skipped: false, failures, feed: null, requestedUrls };
  }

  const filtered = applySiteFilter(tagged, { ...siteFilter, max_articles_per_run: 0 }, now);
  const selected = selectRoutedArticles(filtered, nowMs);
  const maxArticles = Number(siteFilter.max_articles_per_run);
  const articles = selected.slice(0, Number.isFinite(maxArticles) && maxArticles > 0 ? maxArticles : selected.length);
  if (!articles.length || (nowMs - Date.parse(articles[0].date)) >= MAX_CENTRAL_AGE_MS) {
    throw new Error('refresh-routed-feed: shared gatherer catalogue supplied no recent AI stories; leaving existing file unchanged.');
  }

  const feed = buildFeedDocument(articles, now);
  if (write) writeFeed(outputPath, feed);
  return { wrote: write, skipped: false, failures, feed, requestedUrls };
}

function parseArgs(argv) {
  const args = { pipelineDir: process.env.NEWS_PIPELINE_DIR || DEFAULT_PIPELINE_DIR };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--pipeline') args.pipelineDir = argv[index + 1] || args.pipelineDir;
  }
  return args;
}

async function main() {
  const { pipelineDir } = parseArgs(process.argv.slice(2));
  const result = await refreshRoutedFeed({ pipelineDir });
  if (result.skipped) return;
  if (!result.feed) {
    throw new Error(`refresh-routed-feed: shared catalogue fetch failed (${result.failures.join('; ') || 'majority of sources unavailable'}).`);
  }
  const newest = result.feed.articles[0]?.date;
  console.log(
    `refresh-routed-feed: wrote ${result.feed.article_count} catalogue stories to ${ROUTED_FEED_FILE}${newest ? ` (newest ${newest})` : ''}.`,
  );
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((error) => {
    console.error(error?.message || error);
    process.exitCode = 1;
  });
}

export {
  CATALOGUE_PROVENANCE,
  DEFAULT_PIPELINE_DIR,
  OUTPUT_PATH,
  SITE_SLUG,
};
