import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import sax from 'sax';
import { isBlockedSource } from '../../src/data/source-policy';
import { isCalendarDay, londonDay, selectLabUpdates, type LabUpdate } from './official-release-sources';

type Source = {
  provider: string;
  url: string;
  parse: (body: string, url: string) => LabUpdate[];
};

function dateFrom(value: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return isCalendarDay(value) ? value : null;
  if (!/\d{4}/.test(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? londonDay(new Date(timestamp)) : null;
}

function entry(title: string, published: string, link: string, base: string): LabUpdate[] {
  const date = dateFrom(published.trim());
  const url = URL.parse(link.trim(), base);
  title = title.replace(/\s+/g, ' ').trim();
  return date && link.trim() && url && title && title.length <= 300
    ? [{ title, date, url: url.href }] : [];
}

function parseSyndication(body: string, url: string): LabUpdate[] {
  const options = { xmlns: false, strictEntities: true };
  const parser = sax.parser(true, options);
  const stack: string[] = [];
  const updates: LabUpdate[] = [];
  let isFeed = false;
  let fields: Record<string, string> | undefined;
  let itemDepth = 0;
  parser.ondoctype = () => { throw new Error('DOCTYPE is forbidden in provider feeds'); };
  parser.onopentag = (tag) => {
    const name = tag.name.toLowerCase();
    if (stack.length === 0) isFeed = name === 'rss' || name === 'feed';
    stack.push(name);
    if ((name === 'item' && stack.length === 3 && stack[1] === 'channel') ||
        (name === 'entry' && stack.length === 2 && stack[0] === 'feed')) {
      fields = {};
      itemDepth = stack.length;
    }
    if (fields && stack.length === itemDepth + 1 && name === 'link'
      && (!tag.attributes.rel || tag.attributes.rel === 'alternate')
      && typeof tag.attributes.href === 'string') {
      fields.link = tag.attributes.href;
    }
  };
  const capture = (value: string) => {
    if (!fields || stack.length <= itemDepth) return;
    const field = stack[itemDepth];
    if (['title', 'link', 'pubdate', 'published', 'updated'].includes(field)) {
      fields[field] = (fields[field] ?? '') + value;
    }
  };
  parser.ontext = capture;
  parser.oncdata = capture;
  parser.onclosetag = () => {
    if (fields && stack.length === itemDepth) {
      const published = fields.pubdate || fields.published;
      for (const update of entry(fields.title ?? '', published || fields.updated || '', fields.link ?? '', url)) {
        updates.push(published ? update : { ...update, dateIsUpdate: true });
      }
      fields = undefined;
    }
    stack.pop();
  };
  parser.write(body).close();
  if (!isFeed) throw new Error('Expected an RSS or Atom feed');
  return updates;
}

type HtmlNode = DefaultTreeAdapterTypes.Node;

function* descendants(node: HtmlNode): IterableIterator<HtmlNode> {
  yield node;
  if ('childNodes' in node) {
    for (const child of node.childNodes) yield* descendants(child);
  }
}

const attr = (node: HtmlNode | undefined, name: string) =>
  node && 'attrs' in node ? node.attrs.find(attribute => attribute.name === name)?.value : undefined;
const text = (node: HtmlNode | undefined): string =>
  node ? [...descendants(node)].flatMap(child => 'value' in child ? [child.value] : []).join(' ').trim() : '';

function parseNewsCards(body: string, url: string, provider: 'anthropic' | 'mistral' | 'zhipu'): LabUpdate[] {
  const html = parse(body);
  const cards = [...descendants(html)].filter(node => node.nodeName === (provider === 'anthropic' ? 'li' : 'article'));
  const updates = cards.flatMap(card => {
    const nodes = [...descendants(card)];
    const heading = nodes.find(node => node.nodeName === 'h2');
    const link = provider === 'anthropic'
      ? nodes.find(node => node.nodeName === 'a' && attr(node, 'href')?.startsWith('/news/'))
      : (heading && [...descendants(heading)].find(node => node.nodeName === 'a')) ??
        nodes.find(node => node.nodeName === 'a' && attr(node, 'href')?.startsWith('/news/'));
    const time = nodes.find(node => node.nodeName === 'time');
    // Mistral renders a plain date paragraph inside each news article.
    const date = attr(time, 'datetime') || text(time) || (provider === 'mistral'
      ? text(nodes.find(node => node.nodeName === 'p' && /^[A-Za-z]+ \d{1,2}, \d{4}$/.test(text(node)))) : '');
    return entry(text(provider === 'anthropic' ? link : heading), date, attr(link, 'href') ?? '', url);
  });
  if (!updates.length) throw new Error('No dated news cards recognised');
  return updates;
}

function releaseRow(modelName: string, date: string, url: string): LabUpdate[] {
  return entry(modelName, date, url, url).map(update => ({ ...update, modelName }));
}

function parseMiniMax(body: string): LabUpdate[] {
  const url = 'https://platform.minimax.io/docs/release-notes/models';
  const pattern = /^#### ([A-Za-z]+\.? \d{1,2}, \d{4})[ \t]*\r?\n\s*> \[card\] (?:\[([^\]\n]+)\]\((https:\/\/[^)\s]+)\)|([^\n\r]+))/gm;
  return [...body.matchAll(pattern)].flatMap(([, date, linkTitle, link, plainTitle]) =>
    releaseRow((linkTitle || plainTitle).trim(), date, link || url));
}

function parseQwenChangelog(body: string): LabUpdate[] {
  const url = 'https://docs.qwencloud.com/changelog/models';
  return [...body.matchAll(/<Update label="([A-Za-z]+ \d{1,2}, \d{4})">([\s\S]*?)<\/Update>/g)]
    .flatMap(([, date, block]) => {
      const anchor = date.toLowerCase().replace(',', '').replaceAll(' ', '-');
      return [...block.matchAll(/^\s*### ([a-z][a-z0-9.-]+)\s*$/gim)]
        .flatMap(([, name]) => releaseRow(name, date, `${url}#${anchor}`));
    });
}

function parseZaiChangelog(body: string): LabUpdate[] {
  const url = 'https://docs.z.ai/release-notes/new-released';
  return [...body.matchAll(/^\*\*(\d{4}-\d{2}-\d{2})\*\*[ \t]*\r?\n\s*(GLM[-.a-z0-9]+)[ \t]*$/gim)]
    .flatMap(([, date, name]) => releaseRow(name, date, `${url}#${date}`));
}

// Public channels only. Retain title, publication day and official link. The
// collector never stores article bodies or retries authentication/rate limits.
export const providerReleaseFeeds: readonly Source[] = [
  { provider: 'openai', url: 'https://openai.com/news/rss.xml', parse: parseSyndication },
  { provider: 'google', url: 'https://blog.google/innovation-and-ai/technology/ai/rss/', parse: parseSyndication },
  { provider: 'google', url: 'https://deepmind.google/blog/rss.xml', parse: parseSyndication },
  { provider: 'anthropic', url: 'https://www.anthropic.com/news', parse: (body, url) => parseNewsCards(body, url, 'anthropic') },
  { provider: 'mistral', url: 'https://mistral.ai/news/', parse: (body, url) => parseNewsCards(body, url, 'mistral') },
  { provider: 'alibaba', url: 'https://github.com/QwenLM/Qwen4/releases.atom', parse: parseSyndication },
  { provider: 'alibaba', url: 'https://docs.qwencloud.com/changelog/models.md', parse: parseQwenChangelog },
  { provider: 'minimax', url: 'https://platform.minimax.io/docs/release-notes/models.md', parse: parseMiniMax },
  { provider: 'zhipu', url: 'https://docs.z.ai/release-notes/new-released.md', parse: parseZaiChangelog },
  { provider: 'zhipu', url: 'https://autoclaw.z.ai/en/blog/model/', parse: (body, url) => parseNewsCards(body, url, 'zhipu') },
  {
    provider: 'amazon',
    url: 'https://aws.amazon.com/about-aws/whats-new/recent/feed/',
    parse: (body, url) => parseSyndication(body, url).filter(update =>
      /\b(?:Bedrock|SageMaker|Ergo|foundation model|generative AI)\b/i.test(update.title)),
  },
];

async function readBody(response: Response): Promise<string> {
  if (!response.body) throw new Error('Missing response body');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const limit = 4 * 1024 * 1024;
  let size = 0;
  let body = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) return body + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('Response exceeds 4 MiB');
    }
    body += decoder.decode(value, { stream: true });
  }
}

export async function collectProviderReleaseFeeds(
  today: string,
  sources = providerReleaseFeeds,
  request = fetch,
): Promise<LabUpdate[]> {
  const results = await Promise.all(sources.map(async source => {
    try {
      if (isBlockedSource(source.url)) throw new Error('Source blocked by publication policy');
      const response = await request(source.url, {
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        headers: { 'User-Agent': 'AIRH-ReleaseDesk/1.0 (+https://theairesourcehub.com/collection-policy/)' },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const updates = selectLabUpdates(source.provider,
        source.parse(await readBody(response), source.url).filter(item => !isBlockedSource(item.url)), today);
      console.log(`[release sources] ${source.url}: ${updates.length} dated updates`);
      return updates;
    } catch (error) {
      console.warn(`[release sources] ${source.url}: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }));
  return results.flat();
}
