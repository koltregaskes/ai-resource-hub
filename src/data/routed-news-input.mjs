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

export function selectRoutedArticles(articles, generatedMs) {
  const byUrl = new Map();
  for (const article of articles) {
    const title = text(article?.title);
    const source = text(article?.source);
    const summary = text(article?.summary);
    const date = Date.parse(text(article?.date));
    const url = URL.parse(text(article?.url));
    if (!title || !source || !url || url.protocol !== 'https:' || url.username || url.password) continue;
    if (!Number.isFinite(date) || date > generatedMs || generatedMs - date > 3 * 86_400_000) continue;
    const category = text(article.category);
    if (!hasReportingDate(url, date) || !relevant({ title, summary, category }, url)) continue;
    url.hash = '';
    const tags = Array.isArray(article.tags) ? article.tags.map(text).filter(Boolean) : [];
    const importance = Number.isFinite(article.importance) ? article.importance : 0;
    const item = { title, url: url.href, source, summary, category, tags, importance, date: new Date(date).toISOString() };
    byUrl.set(item.url, item);
  }
  return [...byUrl.values()].sort((a, b) => b.date.localeCompare(a.date) || a.url.localeCompare(b.url));
}
