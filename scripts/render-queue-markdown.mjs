import { readFileSync } from 'node:fs';
import { parseFragment, serialize } from 'parse5';
import { markdownToHtml } from 'satteri';

const allowedTags = new Set([
  'a', 'blockquote', 'br', 'code', 'del', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'hr', 'li', 'ol', 'p', 'pre', 'strong', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul',
]);
const base = new URL('https://theairesourcehub.com/');

function isSafeLink(href) {
  if (!href || /[\s\\]/u.test(href)) return false;
  try {
    const url = new URL(href, base);
    const relative = (href.startsWith('/') && !href.startsWith('//')) || href.startsWith('#');
    return (relative ? url.origin === base.origin : href.startsWith('https://')) &&
      !url.username && !url.password;
  } catch {
    return false;
  }
}

function sanitise(node) {
  for (const child of node.childNodes ?? []) {
    if (child.nodeName === '#text') continue;
    if (!allowedTags.has(child.tagName) || child.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
      throw new Error(`Unsupported article markup: ${child.nodeName}`);
    }
    const href = child.attrs.find(attr => attr.name === 'href');
    if (child.tagName === 'a' && !isSafeLink(href?.value)) {
      throw new Error('Unsupported article link');
    }
    child.attrs = child.tagName === 'a' ? [href] : [];
    sanitise(child);
  }
}

const markdown = readFileSync(0, 'utf8');
const fragment = parseFragment(markdownToHtml(markdown).html);
sanitise(fragment);
process.stdout.write(serialize(fragment));
