#!/usr/bin/env node
/**
 * Estate release gate: prove a deployed preview can survive its first visitor
 * before the release is promoted.
 *
 * Usage:
 *   node gate.mjs --site <site-id> --base <preview-url> [--report <file>]
 *   node gate.mjs --site <site-id> --dir <built-output-dir> [--report <file>]
 *
 * --base checks a deployed preview over HTTP (a PR preview URL, a Pages
 * preview, or a local static server pointed at the exact release artifact).
 * --dir checks an already-built artifact directory without a server.
 *
 * Checks, per sites/<site-id>.json:
 *   journeys   - critical routes must answer 200 and contain required markers
 *                in the server-rendered HTML (the rendering check), must not
 *                contain failure markers, and listed subresources must answer.
 *   freshness  - published data files must carry a timestamp inside their
 *                cadence (json_timestamp / json_dates / rss kinds).
 *
 * Exit 0 = PASS, exit 2 = HELD (a check failed; do not promote), exit 1 = the
 * gate itself could not run (bad args, missing manifest, unreachable base
 * beyond per-check failures which are HELD not crashes).
 *
 * Zero dependencies; Node 18+ (global fetch).
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TIMEOUT_MS = 20_000;

const FAILURE_MARKERS = [
  'Application error', 'Internal Server Error', 'This page could not be found',
  '404 - File or directory not found', 'PAGES SITE NOT FOUND',
  'There is no GitHub Pages site here',
];

function parseArgs(argv) {
  const args = { site: null, base: null, dir: null, report: null, stale: null };
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--site') args.site = argv[++i];
    else if (a === '--base') args.base = argv[++i];
    else if (a === '--dir') args.dir = argv[++i];
    else if (a === '--report') args.report = argv[++i];
    else if (a === '--manifest') args.manifest = argv[++i];
    else if (a === '--stale') {
      args.stale = argv[++i];
      if (!['warn', 'fail'].includes(args.stale)) throw new Error('--stale must be warn or fail');
    }
    else if (a === '--help' || a === '-h') args.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return args;
}

async function loadManifest(siteId, manifestPath) {
  const file = manifestPath || path.join(HERE, 'sites', `${siteId}.json`);
  if (!existsSync(file)) throw new Error(`no manifest for site "${siteId}" (expected ${file})`);
  return JSON.parse(await readFile(file, 'utf8'));
}

async function fetchText(url) {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'user-agent': 'rooms-os-release-gate/1.0' },
  });
  const body = await res.text();
  return { status: res.status, url: res.url, body, contentType: res.headers.get('content-type') || '' };
}

async function readDirFile(root, urlPath) {
  // Map a URL path to a file inside the artifact dir. Supports index.html
  // directory indexes and .html extension resolution like a static host.
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel.endsWith('/')) rel += 'index.html';
  let file = path.join(root, rel);
  const candidates = [file];
  if (!path.extname(file)) candidates.push(`${file}.html`, path.join(file, 'index.html'));
  for (const c of candidates) {
    try {
      const s = await stat(c);
      if (s.isFile()) return { status: 200, body: await readFile(c, 'utf8'), contentType: guessType(c) };
    } catch { /* try next */ }
  }
  return { status: 404, body: '', contentType: '' };
}

function guessType(file) {
  if (file.endsWith('.json')) return 'application/json';
  if (file.endsWith('.xml')) return 'application/xml';
  return 'text/html';
}

// Manifest paths are site-relative: the caller's --base is the site root
// (a deployed URL like https://host/prefix/ or a local preview server root),
// so "/news.html" and "news.html" both mean <site-root>/news.html and "/"
// means the site root itself.
function sitePath(urlPath) {
  let p = urlPath.split('?')[0];
  while (p.startsWith('/')) p = p.slice(1);
  return p;
}

function resolve(base, urlPath) {
  if (/^https?:\/\//.test(urlPath)) return urlPath;
  const b = base.endsWith('/') ? base : `${base}/`;
  return new URL(sitePath(urlPath), b).toString();
}

async function get(source, urlPath) {
  if (source.dir) return readDirFile(source.dir, `/${sitePath(urlPath)}`);
  return fetchText(resolve(source.base, urlPath));
}

function checkJourney(source, journey) {
  return async () => {
    const name = `journey ${journey.path}`;
    let res;
    try {
      res = await get(source, journey.path);
    } catch (err) {
      return { name, ok: false, detail: `request failed: ${err.message}` };
    }
    const want = journey.expect_status ?? 200;
    if (res.status !== want) {
      return { name, ok: false, detail: `answered ${res.status}, expected ${want}` };
    }
    const problems = [];
    for (const marker of journey.must_not_contain || []) {
      if (res.body.includes(marker)) problems.push(`contains forbidden marker "${marker}"`);
    }
    for (const marker of FAILURE_MARKERS) {
      if (res.body.includes(marker)) problems.push(`contains failure marker "${marker}"`);
    }
    for (const marker of journey.must_contain || []) {
      if (!res.body.includes(marker)) problems.push(`missing required marker "${marker}"`);
    }
    if (journey.min_bytes && res.body.length < journey.min_bytes) {
      problems.push(`body only ${res.body.length} bytes, expected >= ${journey.min_bytes}`);
    }
    for (const sub of journey.subresources || []) {
      try {
        const s = await get(source, sub);
        if (s.status < 200 || s.status >= 400) problems.push(`subresource ${sub} answered ${s.status}`);
      } catch (err) {
        problems.push(`subresource ${sub} request failed: ${err.message}`);
      }
    }
    return { name, ok: problems.length === 0, detail: problems.join('; ') || `${res.body.length} bytes OK` };
  };
}

function parseJsonPointer(body, pointer) {
  if (!pointer) return body;
  let node = body;
  for (const part of pointer.split('.')) {
    if (node == null || typeof node !== 'object') return undefined;
    node = node[part];
  }
  return node;
}

// Only real timestamps count. new Date() also turns false, true and null into
// 1970, which would read as merely stale data and pass with --stale warn.
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const RFC822_DATE = /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), )?(\d{1,2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) \d{2}:\d{2}(?::\d{2})? (?:GMT|UT|UTC|Z|[+-]\d{4}|[ECMP][SD]T)$/;
const RFC_MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const EPOCH_MS_FLOOR = Date.UTC(2000, 0, 1);

function toTime(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= EPOCH_MS_FLOOR ? value : NaN;
  if (typeof value !== 'string') return NaN;
  const text = value.trim();
  const iso = ISO_DATE.exec(text);
  const rfc = iso ? null : RFC822_DATE.exec(text);
  if (!iso && !rfc) return NaN;

  const year = Number(iso ? iso[1] : rfc[3]);
  const month = iso ? Number(iso[2]) : RFC_MONTHS.indexOf(rfc[2]) + 1;
  const day = Number(iso ? iso[3] : rfc[1]);
  // Check the written calendar date before parsing applies the time zone.
  const calendar = new Date(0);
  calendar.setUTCFullYear(year, month - 1, day);
  if (calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return NaN;

  return new Date(text).getTime();
}

// Structural well-formedness: one root, matched tags, no stray markup. A feed
// cut off part-way can still hold an intact date that readers never reach.
function isWellFormedXml(body) {
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>\[]*(?:\[[\s\S]*?\])?\s*>|<\/([^\s<>\/]+)\s*>|<([^\s<>\/!?]+)(?:\s+[^\s<>\/=]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*\s*(\/?)>|[^<]+|</y;
  const text = body.replace(/^\uFEFF/, '').trim();
  const open = [];
  let roots = 0;
  while (token.lastIndex < text.length) {
    const match = token.exec(text);
    if (!match) return false;
    const [all, closing, opening, selfClosing] = match;
    if (closing) {
      if (open.pop() !== closing) return false;
    } else if (opening) {
      if (!open.length) roots += 1;
      if (!selfClosing) open.push(opening);
      if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(all)) return false;
    } else if (all === '<') {
      return false;
    } else if (!all.startsWith('<')) {
      if (!open.length && all.trim()) return false;
      if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(all)) return false;
    }
  }
  return roots === 1 && open.length === 0;
}

async function runFreshness(source, probe, now, stale) {
  const name = `freshness ${probe.name || probe.path}`;
  let res;
  try {
    res = await get(source, probe.path);
  } catch (err) {
    return { name, ok: false, detail: `request failed: ${err.message}` };
  }
  if (res.status !== 200) return { name, ok: false, detail: `answered ${res.status}` };

  let newest = -Infinity;
  let seen = 0;
  if (probe.kind === 'json_timestamp') {
    let data;
    try { data = JSON.parse(res.body); } catch { return { name, ok: false, detail: 'not valid JSON' }; }
    newest = toTime(parseJsonPointer(data, probe.pointer));
    seen = 1;
  } else if (probe.kind === 'json_dates') {
    // Newest ISO date or datetime found anywhere in the JSON document.
    try { JSON.parse(res.body); } catch { return { name, ok: false, detail: 'not valid JSON' }; }
    const matches = res.body.match(/\d{4}-\d{2}-\d{2}(?:[T ][0-9:.]+Z?)?/g) || [];
    for (const m of matches) {
      const t = toTime(m.length === 10 ? `${m}T00:00:00Z` : m);
      if (Number.isFinite(t) && t > newest) newest = t;
    }
    seen = matches.length;
  } else if (probe.kind === 'rss') {
    if (!isWellFormedXml(res.body)) return { name, ok: false, detail: 'not well-formed XML' };
    const live = res.body.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, '');
    const matches = live.matchAll(/<(pubDate|lastBuildDate|updated|dc:date)>([^<]+)<\/\1>/g);
    for (const [, , date] of matches) {
      const t = toTime(date);
      if (Number.isFinite(t) && t > newest) newest = t;
      seen += 1;
    }
  } else {
    return { name, ok: false, detail: `unknown freshness kind "${probe.kind}"` };
  }

  if (!Number.isFinite(newest)) {
    return { name, ok: false, detail: `no timestamp found (${seen} candidates)` };
  }
  const ageHours = (now - newest) / 3_600_000;
  const maxHours = probe.max_age_hours;
  const detail = `newest ${new Date(newest).toISOString()} is ${ageHours.toFixed(1)}h old (max ${maxHours}h)`;
  if (ageHours > maxHours) {
    if ((stale || probe.severity || 'fail') === 'warn') return { name, ok: true, detail: `WARN ${detail}` };
    return { name, ok: false, detail };
  }
  if (ageHours < -24) return { name, ok: false, detail: `timestamp ${detail} is in the future` };
  return { name, ok: true, detail };
}

export async function runGate({ siteId, base, dir, manifest: manifestPath, stale, now = Date.now(), log = () => {} }) {
  const manifest = await loadManifest(siteId, manifestPath);
  if (!dir && !base) throw new Error('one of --base or --dir is required');
  const source = dir ? { dir: path.resolve(dir) } : { base: base.replace(/\/+$/, '') };

  const checks = [];
  for (const j of manifest.journeys || []) checks.push({ fn: checkJourney(source, j), kind: 'journey' });
  for (const p of manifest.freshness || []) checks.push({ fn: () => runFreshness(source, p, now, stale), kind: 'freshness' });

  const results = [];
  // Journeys first (they are the visitor path), then freshness probes.
  for (const c of checks) {
    const r = await c.fn();
    results.push(r);
    log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name} — ${r.detail}`);
  }

  const failures = results.filter((r) => !r.ok);
  const held = failures.length > 0;
  const report = {
    site: siteId,
    target: dir ? `dir:${path.resolve(dir)}` : base,
    checked_at: new Date(now).toISOString(),
    verdict: held ? 'HELD' : 'PASS',
    checks: results,
    failed: failures.map((f) => f.name),
  };
  return report;
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help || (!args.site)) {
    console.log('usage: node gate.mjs --site <id> --base <url> | --dir <dir> [--report <file>] [--stale warn|fail]');
    process.exit(args.help ? 0 : 1);
  }
  try {
    const report = await runGate({ siteId: args.site, base: args.base, dir: args.dir, manifest: args.manifest, stale: args.stale });
    const out = JSON.stringify(report, null, 2);
    if (args.report) await (await import('node:fs/promises')).writeFile(args.report, out);
    console.log(out);
    for (const c of report.checks.filter((r) => r.ok && r.detail.startsWith('WARN '))) {
      console.log(`::warning title=Release gate::${c.name}: ${c.detail}`);
    }
    console.log(`\n${report.verdict}: ${report.checks.length - report.failed.length}/${report.checks.length} checks passed for ${args.site}`);
    process.exit(report.verdict === 'PASS' ? 0 : 2);
  } catch (err) {
    console.error(`gate error: ${err.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
