import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  CATALOGUE_PROVENANCE,
  applySiteFilter,
  parseHtml,
  parseRss,
  refreshRoutedFeed,
  shouldSkipForFreshCentralExport,
} from './refresh-routed-feed.mjs';

const SCRIPT_PATH = fileURLToPath(new URL('./refresh-routed-feed.mjs', import.meta.url));
const HARDCODED_RSS_FALLBACK_URLS = [
  'https://techcrunch.com/category/artificial-intelligence/feed/',
  'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
  'https://www.technologyreview.com/topic/artificial-intelligence/feed/',
  'https://huggingface.co/blog/feed.xml',
  'https://feeds.arstechnica.com/arstechnica/technology-lab',
  'https://openai.com/news/rss.xml',
];
const FALLBACK_ONLY_URLS = [
  'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
  'https://feeds.arstechnica.com/arstechnica/technology-lab',
  'https://openai.com/news/rss.xml',
];

const siteFilter = {
  name: 'AI Resource Hub',
  include_tags: ['model_release', 'research_paper', 'open_source'],
  exclude_tags: ['crypto'],
  min_importance_score: 0.5,
  max_articles_per_run: 20,
};

function pipeline(dir, sources) {
  fs.mkdirSync(path.join(dir, 'config'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'site-filters.json'), JSON.stringify({
    tag_keywords: {},
    sites: { 'ai-resource-hub': siteFilter },
  }));
  fs.writeFileSync(path.join(dir, 'config', 'sources.json'), JSON.stringify({ sources }));
}

function rssItem({ title, url, date, summary }) {
  return `<rss version="2.0"><channel><item><title>${title}</title><link>${url}</link><pubDate>${date}</pubDate><description>${summary}</description></item></channel></rss>`;
}

test('public refresh script does not keep the six-URL RSS fallback', () => {
  const source = fs.readFileSync(SCRIPT_PATH, 'utf8');
  assert.doesNotMatch(source, /automated-rss-fallback/);
  assert.doesNotMatch(source, /const FEEDS\s*=/);
  for (const url of FALLBACK_ONLY_URLS) {
    assert.equal(source.includes(url), false, `refresh script still names fallback URL ${url}`);
  }
  assert.match(source, /sources\.json/);
  assert.match(source, /site-filters\.json/);
  assert.match(source, /shared-gatherer-catalogue/);
});

test('a fresh central export is left untouched and no source is fetched', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-routed-feed-'));
  const outputPath = path.join(dir, 'news-feed-latest.json');
  const previous = {
    site: 'AI Resource Hub',
    generated: '2026-12-29T12:00:00.000Z',
    provenance: 'central-routed-export',
    article_count: 1,
    articles: [{ title: 'Central story', url: 'https://example.com/central', source: 'Central', date: '2026-12-29T11:00:00.000Z' }],
  };
  fs.writeFileSync(outputPath, `${JSON.stringify(previous, null, 2)}\n`);
  pipeline(dir, [{
    id: 'catalogue-lab',
    name: 'Catalogue Lab',
    adapter: 'rss',
    url: 'https://catalogue.example/feed.xml',
    tags: ['research_paper'],
    sites: ['ai-resource-hub'],
  }]);

  let fetches = 0;
  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    now: new Date('2026-12-29T18:00:00.000Z'),
    retries: 1,
    fetchImpl: async () => {
      fetches += 1;
      throw new Error('fresh central export must not fetch');
    },
  });

  assert.equal(fetches, 0);
  assert.equal(result.skipped, true);
  assert.equal(shouldSkipForFreshCentralExport(previous, Date.parse('2026-12-29T18:00:00.000Z')), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(outputPath, 'utf8')), previous);
});

test('a stale central export fetches the shared catalogue and hub filter, not the hardcoded RSS fallback', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-routed-feed-'));
  const outputPath = path.join(dir, 'news-feed-latest.json');
  fs.writeFileSync(outputPath, `${JSON.stringify({
    site: 'AI Resource Hub',
    generated: '2026-12-27T00:00:00.000Z',
    provenance: 'automated-rss-fallback',
    article_count: 1,
    articles: [{
      title: 'Old fallback story about AI',
      url: 'https://openai.com/news/old',
      source: 'OpenAI News',
      summary: 'Stale fallback.',
      category: 'ai_research',
      tags: [],
      importance: 0.5,
      date: '2026-12-27T00:00:00.000Z',
    }],
  }, null, 2)}\n`);

  const catalogueUrl = 'https://catalogue.example/research.xml';
  pipeline(dir, [
    {
      id: 'catalogue-lab',
      name: 'Catalogue Lab',
      adapter: 'rss',
      url: catalogueUrl,
      tags: ['research_paper'],
      categories: ['research-lab'],
      sites: ['ai-resource-hub'],
    },
    {
      id: 'other-site',
      name: 'Other Site Feed',
      adapter: 'rss',
      url: 'https://other.example/feed.xml',
      tags: ['research_paper'],
      sites: ['kols-korner'],
    },
  ]);

  const requested = [];
  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    now: new Date('2026-12-29T18:00:00.000Z'),
    retries: 1,
    fetchImpl: async (url) => {
      requested.push(url);
      if (HARDCODED_RSS_FALLBACK_URLS.includes(url) || FALLBACK_ONLY_URLS.includes(url)) {
        throw new Error(`public refresh fell back to hardcoded RSS URL ${url}`);
      }
      if (url !== catalogueUrl) {
        throw new Error(`unexpected fetch ${url}`);
      }
      return {
        ok: true,
        status: 200,
        text: async () => rssItem({
          title: 'Anthropic publishes an AI evaluation paper',
          url: 'https://catalogue.example/eval-paper',
          date: 'Tue, 29 Dec 2026 12:00:00 +0000',
          summary: 'The research paper reports a new AI benchmark.',
        }),
      };
    },
  });

  assert.deepEqual(requested, [catalogueUrl]);
  assert.equal(result.wrote, true);
  assert.equal(result.feed.provenance, CATALOGUE_PROVENANCE);
  const written = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
  assert.equal(written.provenance, 'shared-gatherer-catalogue');
  assert.equal(written.article_count, 1);
  assert.equal(written.articles[0].url, 'https://catalogue.example/eval-paper');
  assert.equal(written.articles[0].source, 'Catalogue Lab');
  assert.deepEqual(written.articles[0].tags, ['research_paper']);
});

test('arXiv replacement announcements are not treated as new public stories', () => {
  const xml = `<?xml version="1.0"?><rss version="2.0"><channel>
    <item><title>Old replacement paper</title><link>https://arxiv.org/abs/1806.06931</link><pubDate>Tue, 29 Dec 2026 00:00:00 -0500</pubDate><description>arXiv:1806.06931v2 Announce Type: replace Abstract: Old work.</description></item>
    <item><title>New AI training paper</title><link>https://arxiv.org/abs/2612.41475</link><pubDate>Tue, 29 Dec 2026 00:00:00 -0500</pubDate><description>arXiv:2612.41475v1 Announce Type: new Abstract: New work.</description></item>
  </channel></rss>`;
  const entries = parseRss(xml, { url: 'https://rss.arxiv.org/rss/cs.LG', maxItems: 40 });
  assert.deepEqual(entries.map((entry) => entry.url), ['https://arxiv.org/abs/2612.41475']);
});

test('an HTML listing with no dated items reads the advertised RSS feed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-routed-feed-'));
  const outputPath = path.join(dir, 'news-feed-latest.json');
  fs.writeFileSync(outputPath, `${JSON.stringify({
    provenance: 'automated-rss-fallback',
    generated: '2026-12-27T00:00:00.000Z',
    articles: [],
  }, null, 2)}\n`);
  const listingUrl = 'https://catalogue.example/ai-listing';
  const feedUrl = 'https://catalogue.example/rss/ai-listing/index.xml';
  pipeline(dir, [{
    id: 'catalogue-listing',
    name: 'Catalogue Listing',
    adapter: 'html',
    url: listingUrl,
    articleLinkPattern: '^https://catalogue\\.example/\\d{4}/',
    tags: ['research_paper'],
    sites: ['ai-resource-hub'],
  }]);

  const requested = [];
  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    now: new Date('2026-12-29T18:00:00.000Z'),
    retries: 1,
    fetchImpl: async (url) => {
      requested.push(url);
      if (FALLBACK_ONLY_URLS.includes(url)) {
        throw new Error(`public refresh fell back to hardcoded RSS URL ${url}`);
      }
      if (url === listingUrl) {
        return {
          ok: true,
          status: 200,
          text: async () => `<html><head><link rel="alternate" type="application/rss+xml" href="/rss/ai-listing/index.xml"></head><body><a href="https://catalogue.example/ai-listing/current-story">Current AI story</a></body></html>`,
        };
      }
      if (url === feedUrl) {
        return {
          ok: true,
          status: 200,
          text: async () => rssItem({
            title: 'Catalogue listing publishes an AI research paper',
            url: 'https://catalogue.example/research-paper',
            date: 'Tue, 29 Dec 2026 12:00:00 +0000',
            summary: 'The research paper reports a new AI benchmark.',
          }),
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    },
  });

  assert.deepEqual(requested, [listingUrl, feedUrl]);
  assert.equal(result.wrote, true);
  assert.equal(result.feed.articles[0].url, 'https://catalogue.example/research-paper');
});

test('an empty arXiv catalogue channel reads the category RSS feed', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-routed-feed-'));
  const outputPath = path.join(dir, 'news-feed-latest.json');
  fs.writeFileSync(outputPath, `${JSON.stringify({
    provenance: 'automated-rss-fallback',
    generated: '2026-12-27T00:00:00.000Z',
    articles: [],
  }, null, 2)}\n`);
  const catalogueUrl = 'https://export.arxiv.org/rss/cs.AI';
  const categoryUrl = 'https://rss.arxiv.org/rss/cs.AI';
  pipeline(dir, [{
    id: 'arxiv-cs-ai',
    name: 'arXiv cs.AI',
    adapter: 'rss',
    url: catalogueUrl,
    tags: ['research_paper'],
    sites: ['ai-resource-hub'],
  }]);

  const requested = [];
  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    now: new Date('2026-12-29T18:00:00.000Z'),
    retries: 1,
    fetchImpl: async (url) => {
      requested.push(url);
      if (url === catalogueUrl) {
        return {
          ok: true,
          status: 200,
          text: async () => '<?xml version="1.0"?><rss version="2.0"><channel><title>cs.AI</title></channel></rss>',
        };
      }
      if (url === categoryUrl) {
        return {
          ok: true,
          status: 200,
          text: async () => rssItem({
            title: 'New language model evaluation paper',
            url: 'https://arxiv.org/abs/2612.49999',
            date: 'Tue, 29 Dec 2026 00:00:00 -0500',
            summary: 'arXiv:2612.49999v1 Announce Type: new Abstract: A new AI evaluation.',
          }),
        };
      }
      throw new Error(`unexpected fetch ${url}`);
    },
  });

  assert.deepEqual(requested, [catalogueUrl, categoryUrl]);
  assert.equal(result.wrote, true);
  assert.equal(result.feed.articles[0].url, 'https://arxiv.org/abs/2612.49999');
});

test('Meta AI listing cards supply a publication date', async () => {
  const html = `<html><body>
    <div class="_amda">
      <a href="https://ai.meta.com/blog/assistive-robotics-university-of-pittsburgh-sam-dino/">Reimagining Independence with Meta AI models</a>
      <div class="_amdj">Open Source</div>
      <div class="_amdj">Jul 27, 2026</div>
    </div>
  </body></html>`;
  const source = {
    id: 'meta-ai-blog',
    name: 'Meta AI Blog',
    adapter: 'html',
    url: 'https://ai.meta.com/blog/',
    articleLinkPattern: '^https://ai\\.meta\\.com/blog/[^/?#]+/?$',
    tags: ['research_paper'],
    sites: ['ai-resource-hub'],
    maxItems: 5,
  };
  const entries = parseHtml(html, {
    ...source,
    htmlCardClasses: ['_amda', '_amc_'],
    htmlDateClasses: ['_amdj', '_amun'],
  });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].date, '2026-07-27T00:00:00.000Z');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-routed-feed-'));
  const outputPath = path.join(dir, 'news-feed-latest.json');
  fs.writeFileSync(outputPath, `${JSON.stringify({
    provenance: 'central-routed-export',
    generated: '2026-12-20T00:00:00.000Z',
    articles: [{
      title: 'Older central AI story',
      url: 'https://example.com/old',
      source: 'Central',
      date: '2026-12-20T00:00:00.000Z',
    }],
  }, null, 2)}\n`);
  pipeline(dir, [source]);
  const requested = [];
  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    now: new Date('2026-07-27T12:00:00.000Z'),
    retries: 1,
    fetchImpl: async (url) => {
      requested.push(url);
      if (url !== source.url) throw new Error(`unexpected fetch ${url}`);
      return { ok: true, status: 200, text: async () => html };
    },
  });
  assert.deepEqual(requested, [source.url]);
  assert.equal(result.wrote, true);
  assert.equal(result.feed.articles[0].date, '2026-07-27T00:00:00.000Z');
});

test('the public article cap is applied after AI selection', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-routed-feed-'));
  const outputPath = path.join(dir, 'news-feed-latest.json');
  fs.writeFileSync(outputPath, `${JSON.stringify({
    provenance: 'automated-rss-fallback',
    generated: '2026-12-27T00:00:00.000Z',
    articles: [],
  }, null, 2)}\n`);
  const catalogueUrl = 'https://catalogue.example/research.xml';
  pipeline(dir, [{
    id: 'catalogue-lab',
    name: 'Catalogue Lab',
    adapter: 'rss',
    url: catalogueUrl,
    tags: ['research_paper'],
    sites: ['ai-resource-hub'],
    maxItems: 3,
  }]);
  const filtersPath = path.join(dir, 'site-filters.json');
  const filters = JSON.parse(fs.readFileSync(filtersPath, 'utf8'));
  filters.sites['ai-resource-hub'].max_articles_per_run = 2;
  fs.writeFileSync(filtersPath, JSON.stringify(filters));
  const items = [
    ['Office furniture sale', 'https://catalogue.example/chairs', 'Tue, 29 Dec 2026 16:00:00 +0000'],
    ['Garden tools weekly', 'https://catalogue.example/tools', 'Tue, 29 Dec 2026 15:00:00 +0000'],
    ['Anthropic publishes an AI evaluation paper', 'https://catalogue.example/eval-paper', 'Tue, 29 Dec 2026 14:00:00 +0000'],
  ].map(([title, url, date]) => `<item><title>${title}</title><link>${url}</link><pubDate>${date}</pubDate><description>${title}</description></item>`).join('');

  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    now: new Date('2026-12-29T18:00:00.000Z'),
    retries: 1,
    fetchImpl: async (url) => {
      if (url !== catalogueUrl) throw new Error(`unexpected fetch ${url}`);
      return {
        ok: true,
        status: 200,
        text: async () => `<rss version="2.0"><channel>${items}</channel></rss>`,
      };
    },
  });

  assert.equal(result.wrote, true);
  assert.deepEqual(result.feed.articles.map((article) => article.url), ['https://catalogue.example/eval-paper']);
});

test('a 403 response tries the fallback user agent', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-routed-feed-'));
  const outputPath = path.join(dir, 'news-feed-latest.json');
  fs.writeFileSync(outputPath, `${JSON.stringify({
    provenance: 'automated-rss-fallback',
    generated: '2026-12-27T00:00:00.000Z',
    articles: [],
  }, null, 2)}\n`);
  const catalogueUrl = 'https://catalogue.example/research.xml';
  pipeline(dir, [{
    id: 'catalogue-lab',
    name: 'Catalogue Lab',
    adapter: 'rss',
    url: catalogueUrl,
    tags: ['research_paper'],
    sites: ['ai-resource-hub'],
  }]);
  const agents = [];
  const result = await refreshRoutedFeed({
    pipelineDir: dir,
    outputPath,
    now: new Date('2026-12-29T18:00:00.000Z'),
    retries: 1,
    fetchImpl: async (url, options) => {
      agents.push(options.headers['user-agent']);
      if (agents.length === 1) {
        return { ok: false, status: 403, url, text: async () => 'forbidden' };
      }
      return {
        ok: true,
        status: 200,
        url,
        text: async () => rssItem({
          title: 'Anthropic publishes an AI evaluation paper',
          url: 'https://catalogue.example/eval-paper',
          date: 'Tue, 29 Dec 2026 12:00:00 +0000',
          summary: 'The research paper reports a new AI benchmark.',
        }),
      };
    },
  });
  assert.equal(agents.length, 2);
  assert.equal(result.wrote, true);
});

test('the hub site filter drops stories that miss include tags', () => {
  const kept = applySiteFilter([{
    title: 'Open model release',
    url: 'https://example.com/release',
    date: '2026-12-29T12:00:00.000Z',
    source: 'Lab',
    tags: ['model_release'],
    importance: 0.5,
    summary: 'A model release.',
    category: 'research-lab',
  }, {
    title: 'Funding round',
    url: 'https://example.com/funding',
    date: '2026-12-29T11:00:00.000Z',
    source: 'Desk',
    tags: ['funding'],
    importance: 0.5,
    summary: 'A funding story.',
    category: 'industry-media',
  }], siteFilter, new Date('2026-12-29T18:00:00.000Z'));
  assert.deepEqual(kept.map((item) => item.url), ['https://example.com/release']);
});
