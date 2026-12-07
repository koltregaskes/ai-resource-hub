import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';

const queue = 'content/queue/items';
const londonDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' });
const monthNames = 'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';
const dates = new RegExp(
  `\\b(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:st|nd|rd|th)? (?:${monthNames}) \\d{4}|(?:${monthNames}) \\d{1,2},? \\d{4})\\b`,
  'gi',
);

function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.childNodes ?? []) {
    const result = find(child, predicate);
    if (result) return result;
  }
}

function text(node, modificationDate) {
  if (node.nodeName === '#text') return node.value;
  if (['script', 'style', 'nav'].includes(node.tagName)) return '';
  if (modificationDate && node.tagName === 'time'
    && node.attrs.some(({name, value}) => name === 'itemprop' && value === 'dateModified')
    && node.attrs.some(({name, value}) => name === 'datetime' && value === modificationDate)
    && calendarDay((node.childNodes ?? []).map(child => child.value ?? '').join('')) === modificationDate) return '';
  const result = (node.childNodes ?? []).map(child => text(child, modificationDate)).join('');
  return ['p', 'li', 'tr', 'figcaption', 'h1', 'h2', 'h3'].includes(node.tagName) ? `${result}\n` : result;
}

function calendarDay(value) {
  const candidate = value.replace(/(\d)(?:st|nd|rd|th) /i, '$1 ');
  const date = new Date(candidate);
  if (!Number.isFinite(date.getTime())) return null;
  const day = date.toISOString().slice(0, 10);
  return /^\d{4}-/.test(candidate) && day !== candidate ? null : day;
}

function publishedBlog(dist) {
  return readdirSync('src/pages/blog').filter(file => file.endsWith('.astro') && file !== 'index.astro').map(file => {
    const slug = file.slice(0, -6);
    const html = parse(readFileSync(join(dist, 'blog', slug, 'index.html'), 'utf8'));
    const article = find(html, node => node.tagName === 'article');
    const schema = find(html, node => node.tagName === 'script' && node.attrs.some(
      attribute => attribute.name === 'type' && attribute.value === 'application/ld+json',
    ) && node.childNodes.some(child => child.value?.includes('"datePublished"')));
    const time = article && find(article, node => node.tagName === 'time' &&
      node.attrs.some(attribute => attribute.name === 'datetime'));
    const metadata = schema ? JSON.parse(schema.childNodes[0].value) : null;
    const date = metadata ? metadata.datePublished :
      time?.attrs.find(attribute => attribute.name === 'datetime').value;
    const description = find(html, node => node.tagName === 'meta' && node.attrs.some(
      attribute => attribute.name === 'name' && attribute.value === 'description',
    ))?.attrs.find(attribute => attribute.name === 'content')?.value;
    if (!article || !date || !calendarDay(date)) throw new Error(`Published blog date missing: ${file}`);
    const modificationDate = metadata?.dateModified;
    const validModificationDate = modificationDate && calendarDay(modificationDate) === modificationDate
      && modificationDate >= date && modificationDate <= londonDate.format(new Date());
    return { file: `src/pages/blog/${file}`, date, body: `${description ?? ''}\n${text(article, validModificationDate ? modificationDate : null)}` };
  });
}

function queued() {
  const datesInUse = new Set();
  return readdirSync(queue).filter(file => file.endsWith('.json')).map(file => {
    const item = JSON.parse(readFileSync(join(queue, file), 'utf8'));
    const publishAt = new Date(item.publish_at);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/.test(item.publish_at) ||
        !calendarDay(item.publish_at.slice(0, 10)) || !Number.isFinite(publishAt.getTime())) {
      throw new Error(`Queue requires a zoned publication time: ${file}`);
    }
    if (item.slug !== file.slice(0, -5) || !item.body?.trim() || !item.title?.trim() || !item.summary?.trim()) {
      throw new Error(`Queue item has missing or inconsistent copy: ${file}`);
    }
    const date = londonDate.format(publishAt);
    if (datesInUse.has(date)) throw new Error(`Two queue slots share ${date}`);
    datesInUse.add(date);
    const body = `${item.title}\n${item.summary}\n${item.body}`;
    return { file: `${queue}/${file}`, date, body };
  });
}

const [dist = 'dist', shared] = process.argv.slice(2);
const articles = [...publishedBlog(dist), ...queued()].map(article => ({ ...article, article: article.file }));
let failures = 0;
for (const article of articles) {
  for (const [index, line] of article.body.split('\n').entries()) {
    // A URL may contain unrelated numbers. The visible link label remains in the scan.
    const prose = line.replace(/https?:\/\/[^\s)<>]+/g, '');
    for (const match of prose.matchAll(dates)) {
      const date = calendarDay(match[0]);
      if (date && date > article.date) {
        console.error(`${article.file}:${index + 1}: ${match[0]} follows publication on ${article.date}`);
        failures += 1;
      }
    }
  }
}

console.log(`Checked publication dates in ${articles.length} articles. ${failures} forward dates.`);
if (shared) {
  const { checkRepository } = await import(pathToFileURL(resolve(shared, 'check.mjs')));
  const report = checkRepository({ site: 'ai-resource-hub', articles });
  for (const { file, line, confidence, phrase } of report.findings) {
    console.log(`${file}:${line} [${confidence}] ${phrase}`);
  }
  console.log(`Shared checker: ${report.counts.articlesChecked} articles, ${report.counts.high} high and ${report.counts.medium} medium findings.`);
  failures += report.counts.high;
}
if (failures) process.exitCode = 1;
