import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse } from 'parse5';

const args = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split(/=(.*)/s, 2)));
const dist = resolve(args.dist || 'dist');
const source = resolve('src/pages');
const now = args['as-of'] ? new Date(args['as-of']) : new Date();
if (!Number.isFinite(+now)) throw new Error('Provide a valid --as-of date');
const ukDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London', dateStyle: 'short' });
const day = 86_400_000;
const heading = /^h[1-6]$/;
const skip = new Set(['script', 'style', 'template', 'noscript', 'svg', 'nav']);
const attr = (node, name) => node.attrs?.find(attribute => attribute.name === name)?.value;
const excluded = node => skip.has(node.tagName) || node.attrs?.some(({ name, value }) =>
  name === 'hidden' || name === 'inert'
  || (name === 'class' && value.split(/\s+/).includes('airh-route-template-chrome'))
  || (name === 'class' && value.split(/\s+/).includes('hidden')
    && !value.split(/\s+/).some(token => /^(sm|md|lg|xl|2xl):/.test(token))));
const clean = value => value.replace(/\s+/g, ' ').trim();
const children = node => (node.childNodes || []).filter(child => !excluded(child));
const elements = nodes => nodes.flatMap(node => [node, ...elements(children(node))]);
const content = node => node.nodeName === '#text' ? node.value : children(node).map(content).join(
  ['p', 'div', 'section', 'article', 'li', 'td', 'tr', 'ul', 'ol'].includes(node.tagName) ? ' ' : '',
);

function files(dir, suffix) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path, suffix) : path.endsWith(suffix) ? [path] : [];
  });
}

const templates = files(source, '.astro').map(file => {
  const name = relative(source, file);
  const parts = name.replace(/\.astro$/, '').split('/');
  if (parts.at(-1) === 'index') parts.pop();
  const pattern = parts.map(part => part.startsWith('[...') ? '.+' : part.startsWith('[') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('/');
  return { name, pattern: new RegExp(`^${pattern}$`), dynamic: parts.filter(part => part.startsWith('[')).length };
}).sort((a, b) => a.dynamic - b.dynamic || b.name.length - a.name.length);

const wording = [
  ['zero-items', /\b0\s+(?:items?|results?|entries|models?)(?=\b)\b/i],
  ['missing-data', /(?:^no data[.!]?$|\b(?:no data (?:available|found)|status unavailable|time unavailable|data unavailable)\b)/i],
  ['placeholder-copy', /\b(?:coming soon|check back soon|TODO|TBD|lorem ipsum|(?:a|is|are|temporary) placeholder)\b/i],
  ['internal-copy', /\b(?:remediation|provenance|pipeline (?:run|receipt|queue|ready)|quarantined rows|raw cache|speed data hidden until)\b/i],
];
const datePattern = /\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?/g;
const ukDatePattern = /\b(\d{1,2}) (Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) (20\d{2})\b/gi;
const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const relativeDate = /\b(?:(?:updated|refreshed|checked|published)[:\s]+(?:just now|now|today|yesterday)|just now|\d+\s*(?:d|days?|h|hours?|m|minutes?) ago)\b/i;
const expectedHours = { news: 24, status: 1, new: 24, 'model-prices': 24, 'pricing-trends': 24 };
function datesIn(value) {
  return [
    ...Array.from(value.matchAll(datePattern), match => match[0]),
    ...Array.from(value.matchAll(ukDatePattern), ([, date, month, year]) =>
      `${year}-${String(monthNames.indexOf(month.slice(0, 3).toLowerCase()) + 1).padStart(2, '0')}-${date.padStart(2, '0')}`),
  ];
}

const findings = [];
const counts = {};
const byTemplate = {};
let pages = 0;
let redirects = 0;

for (const file of files(dist, '.html').sort()) {
  const route = relative(dist, file).replace(/(^|\/)index\.html$/, '').replace(/\.html$/, '').replace(/\/$/, '');
  const all = elements([parse(readFileSync(file, 'utf8'))]);
  if (all.some(node => node.tagName === 'meta' && attr(node, 'http-equiv')?.toLowerCase() === 'refresh')) {
    redirects++;
    continue;
  }
  pages++;
  const template = templates.find(candidate => candidate.pattern.test(route))?.name || 'generated';
  const main = all.find(node => node.tagName === 'main') || all.find(node => node.tagName === 'body');
  if (!main) throw new Error(`Missing body in ${file}`);
  const nodes = elements([main]);
  const flag = (kind, node, value) => {
    const detail = clean(value || content(node)).slice(0, 160);
    const finding = { route: `/${route}`, template, kind, detail };
    findings.push(finding);
    counts[kind] = (counts[kind] || 0) + 1;
    const group = byTemplate[template] ||= { pages: 0, findings: {} };
    group.findings[kind] = (group.findings[kind] || 0) + 1;
  };
  (byTemplate[template] ||= { pages: 0, findings: {} }).pages++;
  const h1s = nodes.filter(node => node.tagName === 'h1');
  if (h1s.length !== 1) flag('h1-count', main, String(h1s.length));

  for (const node of nodes) {
    const { tagName } = node;
    if (!tagName) continue;
    const visible = clean(content(node));
    const usable = candidate => clean(content(candidate)) ||
      elements([candidate]).some(item => ['img', 'video', 'canvas', 'iframe', 'audio', 'input', 'select', 'textarea'].includes(item.tagName));
    const listItems = tagName === 'dl'
      ? children(node).flatMap(child => child.tagName === 'div' ? children(child) : [child])
      : children(node);
    if (['ul', 'ol', 'dl'].includes(tagName) && !listItems.some(child => ['li', 'dt', 'dd'].includes(child.tagName) && usable(child))) {
      flag('empty-list', node, tagName);
    }
    if (tagName === 'table' && !elements([node]).some(child => child.tagName === 'td' && usable(child))) {
      flag('empty-table', node, attr(node, 'id') || clean(content(node)));
    }
    if ((tagName === 'article' || attr(node, 'data-card') !== undefined) && !usable(node)) {
      flag('empty-card', node, tagName);
    }
    if (tagName === 'section') {
      const sectionNodes = elements(children(node));
      const firstHeading = sectionNodes.findIndex(child => heading.test(child.tagName));
      const sectionContent = firstHeading < 0 ? sectionNodes : sectionNodes.slice(firstHeading + 1);
      const labels = new Set(sectionNodes.filter(child => heading.test(child.tagName)).flatMap(child => elements([child])));
      if (!sectionContent.some(child => !labels.has(child) &&
        (child.nodeName === '#text' && clean(child.value) || ['img', 'canvas', 'iframe', 'video', 'audio', 'input'].includes(child.tagName)))) {
        flag('empty-section', node);
      }
    }
    if (heading.test(tagName)) {
      let sibling = node;
      while (!children(sibling.parentNode).slice(children(sibling.parentNode).indexOf(sibling) + 1).some(usable)
        && ['div', 'header'].includes(sibling.parentNode.tagName)) sibling = sibling.parentNode;
      const siblings = children(sibling.parentNode);
      const following = siblings.slice(siblings.indexOf(sibling) + 1).find(usable);
      if (following && heading.test(following.tagName) && Number(following.tagName[1]) <= Number(tagName[1])) {
        flag('heading-without-content', node);
      }
    }

    const hasTextBlock = children(node).some(child =>
      ['p', 'div', 'li', 'td', 'th', 'article', 'section'].includes(child.tagName) && clean(content(child)));
    const childRepeatsText = children(node).some(child => child.tagName && clean(content(child)) === visible);
    if (!visible || visible.length > 500 || hasTextBlock || childRepeatsText && !attr(node, 'datetime')) continue;
    for (const [kind, pattern] of wording) {
      if (pattern.test(visible)) flag(kind, node);
    }
    const machineDate = attr(node, 'datetime');
    const nearbyDates = datesIn(visible);
    if (machineDate) nearbyDates.push(machineDate);
    const future = [...new Set(nearbyDates)].filter(value => {
      const date = new Date(value);
      if (!Number.isFinite(+date)) return false;
      return value.includes('T') ? +date > +now + 300_000 : ukDate.format(date) > ukDate.format(now);
    });
    for (const value of future) {
      const dateContext = clean(content(node.parentNode));
      const scheduled = /\b(?:scheduled|coming into effect|takes effect|expected|upcoming|next anniversary)\b/i.test(dateContext)
        || /^(?:events|milestones)(?:\/|$)/.test(route) && !/updated|checked|published/i.test(dateContext);
      flag(scheduled ? 'scheduled-date-review' : 'future-date', node, value);
    }
    if (/\b(?:(?:0?[1-9]|1[0-2])\/(?:1[3-9]|2\d|3[01])\/\d{4}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?) \d{1,2}, \d{4})\b/.test(visible)) flag('us-date', node);
    if (/\b\d{1,2}:\d{2}\s*(?:[AP]M\s*)?(?:UTC|GMT[+-]\d|P[DS]T|E[DS]T|C[DS]T)\b/i.test(visible)) flag('non-uk-time', node);

    if (relativeDate.test(visible) && !/\b(?:more than|within|less than|up to|at least|older than)\b/i.test(visible)) {
      const localTimes = elements([node]).map(candidate => attr(candidate, 'datetime')).filter(Boolean);
      const parent = node.parentNode;
      const siblingTimes = ['main', 'body'].includes(parent.tagName) ? [] : children(parent)
        .filter(candidate => candidate !== node && (candidate.tagName === 'time' || candidate.tagName === 'span'))
        .flatMap(candidate => attr(candidate, 'datetime') || datesIn(clean(content(candidate))));
      const timestamps = localTimes.length ? localTimes : nearbyDates.length ? nearbyDates : siblingTimes;
      const interval = (expectedHours[route.split('/')[0]] ?? 24) * day / 24;
      const dated = timestamps.map(value => +new Date(value)).filter(Number.isFinite);
      if (dated.length && +now - Math.max(...dated) > interval) flag('stale-relative-date', node);
      if (!dated.length) flag('relative-date-review', node);
    }
  }
}

if (!pages) throw new Error(`No public HTML pages under ${dist}`);
const report = { asOf: now.toISOString(), pages, redirects, counts, byTemplate, findings };
if (args.report) writeFileSync(args.report, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ pages, redirects, counts }));

// Review findings need context, such as whether a date is an event or a claim
// about a dataset. Every other finding needs a fix or a recorded exception.
if (args.baseline) {
  const exceptions = JSON.parse(readFileSync(args.baseline, 'utf8'));
  const fingerprint = ({ route, kind, detail }) => JSON.stringify([route, kind, detail]);
  const remaining = new Map(exceptions.map(exception => [fingerprint(exception), exception.count]));
  const regressions = findings.filter(finding => {
    if (finding.kind.endsWith('-review')) return false;
    const key = fingerprint(finding);
    const left = remaining.get(key) || 0;
    if (!left) return true;
    remaining.set(key, left - 1);
    return false;
  });
  if (regressions.length) {
    console.error(JSON.stringify(regressions, null, 2));
    process.exitCode = 1;
  }
}
