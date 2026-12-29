import categoriesConfig from '../../shared/news-categories.json' with { type: 'json' };
import { compareCodePoints, gateRows } from '../../shared/edition-gate.mjs';

export const ROUTED_FEED_SITE = 'AI Resource Hub';
export const ROUTED_FEED_FILE = 'src/data/news-feed-latest.json';

const aiTopic = /\b(?:AI|artificial intelligence|machine learning|deep learning|reinforcement learning|language models?|foundation models?|multimodal models?|diffusion models?|LLMs?|agentic|coding agents?|chatbots?|OpenAI|Anthropic|DeepMind|ChatGPT|Qwen\d*|GPT[- ]?\d[\w.-]*|Claude Code|Gemini CLI|Mistral Vibe|MAI Transcribe|Zhipu|robots?|robotics|neural networks?|model weights)\b/i;
const reportingVerb = /\b(?:models?|training|inference|weights|benchmarks?|chip[s]?|agents?|AI|safety|research|launch(?:es|ed)?|api)\b/i;

function relevant({ title, summary, category }, url) {
  if (/\b(?:Palantir|Nvidia|Jensen Huang)\b/i.test(title) && !reportingVerb.test(title)) return false;
  if (aiTopic.test(title)) return true;
  if (category === 'ai_research' && url.hostname === 'machinelearning.apple.com') return true;
  if (url.hostname === 'github.com' && /^\/(?:google-gemini\/gemini-cli|charmbracelet\/crush)\/releases\/tag\//.test(url.pathname)) return true;
  return reportingVerb.test(title) && aiTopic.test(summary);
}

const mitDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});

function hasReportingDate(url, timestamp) {
  if (url.hostname === 'mistral.ai' && url.pathname.startsWith('/products/')) return false;
  if (url.hostname === 'github.com' && /\/releases\/tag\/(?:[^/]*[._-])?nightly(?:[._-][^/]*)?\/?$/i.test(url.pathname)) return false;
  if (url.hostname === 'news.mit.edu') {
    // MIT article permalinks encode the publication date. Its listing can
    // arrive with a more recent ingestion timestamp in the routed export.
    const match = /^\/(?:index(?:\.|%2e)php\/)?(\d{4})\/[^/]+-(\d{2})(\d{2})\/?$/i.exec(url.pathname);
    if (match) {
      const [, year, month, day] = match;
      const publisherDate = `${year}-${month}-${day}`;
      return publisherDate === new Date(timestamp).toISOString().slice(0, 10) || publisherDate === mitDay.format(timestamp);
    }
  }
  return true;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

const FEED_WINDOW_MS = 3 * 86_400_000;
const feedCategories = categoriesConfig.legacyMap.newsFeed;

function storyId(value) {
  const url = URL.parse(text(value));
  if (!url || !/^https?:$/.test(url.protocol)) return null;
  url.hash = '';
  return url.href;
}

/**
 * What the edition must wait for. Reads the feed as it arrived, before
 * selectRoutedArticles drops bad rows and merges duplicates.
 *   unplaced: rows no site can claim (these hold the whole edition)
 *   held:     stories whose copies disagree on the category (left out of the edition)
 * Rows with a valid date outside the feed's three-day window are ignored.
 */
export function auditRoutedArticles(articles, generatedMs) {
  const rows = [];
  rows.length = articles.length;
  for (let i = 0; i < articles.length; i++) {
    if (!Object.hasOwn(articles, i)) continue;
    const article = articles[i];
    if (!article || typeof article !== 'object' || Array.isArray(article)) { rows[i] = article; continue; }
    const category = text(article.category);
    const mapped = Object.hasOwn(feedCategories, category) ? feedCategories[category] : 'industry';
    rows[i] = {
      site: article.site === undefined ? ROUTED_FEED_SITE : article.site,
      id: storyId(article.url),
      // An excluded topic (null) still has to agree with any other copy of the same story.
      main: [mapped ?? 'excluded'],
    };
  }
  const { held, unplaced } = gateRows(rows, {
    site: ROUTED_FEED_SITE,
    categories: [...categoriesConfig.categories.map(({ id }) => id), 'excluded'],
  });
  return {
    held,
    unplaced: unplaced.filter(({ row }) => !(generatedMs - Date.parse(text(articles[row - 1]?.date)) > FEED_WINDOW_MS)),
  };
}

/** Only written when there is something to report, so a clean feed file keeps its shape. */
export function holdFields({ held, unplaced }) {
  return { ...(held.length ? { held } : {}), ...(unplaced.length ? { unplaced } : {}) };
}

export function selectRoutedArticles(articles, generatedMs) {
  const byUrl = new Map();
  for (const article of articles) {
    const title = text(article?.title);
    const source = text(article?.source);
    const summary = text(article?.summary);
    const date = Date.parse(text(article?.date));
    const url = URL.parse(text(article?.url));
    if (!title || !source || !url || url.protocol !== 'https:' || url.username || url.password) continue;
    if (!Number.isFinite(date) || date > generatedMs || generatedMs - date > FEED_WINDOW_MS) continue;
    const category = text(article.category);
    if (!hasReportingDate(url, date) || !relevant({ title, summary, category }, url)) continue;
    url.hash = '';
    const tags = Array.isArray(article.tags) ? article.tags.map(text).filter(Boolean) : [];
    const importance = Number.isFinite(article.importance) ? article.importance : 0;
    const item = { title, url: url.href, source, summary, category, tags, importance, date: new Date(date).toISOString() };
    byUrl.set(item.url, item);
  }
  return [...byUrl.values()].sort((a, b) => compareCodePoints(b.date, a.date) || compareCodePoints(a.url, b.url));
}
