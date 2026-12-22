import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runGate } from './gate.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, 'fixtures');
const MANIFEST = path.join(FIXTURES, 'manifest.json');
// Fixed clock so the fixture timestamps stay inside their cadence.
const NOW = Date.parse('2026-12-22T00:00:00Z');

function serve(root) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(FIXTURES, 'serve.mjs'), root, '0'], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    child.stdout.on('data', (d) => {
      buf += d;
      const m = buf.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) resolve({ child, base: `http://127.0.0.1:${m[1]}` });
    });
    child.on('exit', () => reject(new Error('fixture server exited early')));
    setTimeout(() => reject(new Error('fixture server did not start')), 5000);
  });
}

test('healthy preview over HTTP passes every check', async () => {
  const { child, base } = await serve(path.join(FIXTURES, 'healthy'));
  try {
    const report = await runGate({ siteId: 'fixture-site', base, manifest: MANIFEST, now: NOW });
    assert.equal(report.verdict, 'PASS', JSON.stringify(report.checks.filter((c) => !c.ok), null, 2));
    assert.equal(report.failed.length, 0);
  } finally {
    child.kill();
  }
});

test('broken preview over HTTP is HELD with named failures', async () => {
  const { child, base } = await serve(path.join(FIXTURES, 'broken'));
  try {
    const report = await runGate({ siteId: 'fixture-site', base, manifest: MANIFEST, now: NOW });
    assert.equal(report.verdict, 'HELD');
    const failed = report.checks.filter((c) => !c.ok).map((c) => c.name);
    assert.ok(failed.some((n) => n.includes('/')), 'expected a journey failure');
    assert.ok(failed.some((n) => n.includes('feed')), 'expected stale feed failure');
    assert.ok(failed.some((n) => n.includes('digests')), 'expected missing digest index failure');
  } finally {
    child.kill();
  }
});

test('healthy artifact directory passes without a server', async () => {
  const report = await runGate({ siteId: 'fixture-site', dir: path.join(FIXTURES, 'healthy'), manifest: MANIFEST, now: NOW });
  assert.equal(report.verdict, 'PASS', JSON.stringify(report.checks.filter((c) => !c.ok), null, 2));
});

test('broken artifact directory is HELD', async () => {
  const report = await runGate({ siteId: 'fixture-site', dir: path.join(FIXTURES, 'broken'), manifest: MANIFEST, now: NOW });
  assert.equal(report.verdict, 'HELD');
});

async function probeOne(probe, body, options = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'gate-'));
  await writeFile(path.join(dir, 'feed'), body);
  const manifest = path.join(dir, 'manifest.json');
  await writeFile(manifest, JSON.stringify({ freshness: [{ path: '/feed', max_age_hours: 96, ...probe }] }));
  return runGate({ siteId: 'x', dir, manifest, now: NOW, ...options });
}

test('a truncated JSON index is HELD even though it names a recent date', async () => {
  const report = await probeOne({ kind: 'json_dates' }, '{"files":["digest-2026-12-21.md"');
  assert.equal(report.verdict, 'HELD');
});

test('RSS dates in updated and dc:date elements are read', async () => {
  for (const tag of ['pubDate', 'updated', 'dc:date']) {
    const report = await probeOne({ kind: 'rss' }, `<feed><${tag}>2026-12-21T12:00:00Z</${tag}></feed>`);
    assert.equal(report.verdict, 'PASS', tag);
  }
});

test('stale data holds by default and only warns with stale=warn', async () => {
  const probe = { kind: 'json_timestamp', pointer: 'generated' };
  const old = '{"generated":"2026-01-01T00:00:00Z"}';
  assert.equal((await probeOne(probe, old)).verdict, 'HELD');
  const warned = await probeOne(probe, old, { stale: 'warn' });
  assert.equal(warned.verdict, 'PASS');
  assert.match(warned.checks[0].detail, /^WARN /);
});

test('stale=warn still holds unreadable, missing and future data', async () => {
  const probe = { kind: 'json_timestamp', pointer: 'generated' };
  for (const body of ['{"generated":', '{}', '{"generated":"2027-06-01T00:00:00Z"}']) {
    assert.equal((await probeOne(probe, body, { stale: 'warn' })).verdict, 'HELD', body);
  }
});

test('non-timestamps are HELD, not read as merely stale', async () => {
  const probe = { kind: 'json_timestamp', pointer: 'generated' };
  for (const value of ['false', 'true', 'null', '0', '1', '[]', '{}', '""', '"0"', '"yesterday"', '"2026-02-30"']) {
    const report = await probeOne(probe, `{"generated":${value}}`, { stale: 'warn' });
    assert.equal(report.verdict, 'HELD', value);
  }
});

test('impossible calendar dates are held in JSON and XML even with stale warnings', async () => {
  for (const date of [
    '2026-02-30',
    '2026-04-31T23:59:00-05:00',
    '30 Feb 2026 12:00:00 GMT',
    'Sun, 29 Feb 2026 12:00 +0100',
    '31 Apr 2026 12:00 UTC',
  ]) {
    const options = { stale: 'warn' };
    const json = await probeOne({ kind: 'json_timestamp', pointer: 'generated' }, JSON.stringify({ generated: date }), options);
    const rss = await probeOne({ kind: 'rss' }, `<rss><channel><pubDate>${date}</pubDate></channel></rss>`, options);
    assert.equal(json.verdict, 'HELD', date);
    assert.equal(rss.verdict, 'HELD', date);
  }
});

test('valid leap days stay valid when the offset moves the UTC date', async () => {
  for (const date of ['2024-02-29T23:59:00-05:00', 'Thu, 29 Feb 2024 23:59 -0500']) {
    const probe = { kind: 'json_timestamp', pointer: 'generated' };
    const report = await probeOne(probe, JSON.stringify({ generated: date }), { stale: 'warn' });
    assert.equal(report.verdict, 'PASS', date);
    assert.match(report.checks[0].detail, /^WARN /);
  }
});

test('supported timestamp types and formats are accepted', async () => {
  const probe = { kind: 'json_timestamp', pointer: 'generated' };
  for (const value of [`${NOW - 3_600_000}`, '"2026-12-21"', '"2026-12-21T12:00:00.123+00:00"', '"Mon, 21 Dec 2026 12:00:00 GMT"']) {
    assert.equal((await probeOne(probe, `{"generated":${value}}`)).verdict, 'PASS', value);
  }
});

test('a truncated or malformed feed is HELD despite an intact date', async () => {
  const date = '<pubDate>Mon, 21 Dec 2026 12:00:00 GMT</pubDate>';
  for (const body of [
    `<rss><channel>${date}<item><title>Cut`,
    `<rss><channel>${date}</channel>`,
    `<rss><channel>${date}</item></channel></rss>`,
    `<rss>${date}</rss><rss></rss>`,
    `<rss>${date}<title>A & B</title></rss>`,
    `<rss>${date}<!-- unclosed</rss>`,
  ]) {
    assert.equal((await probeOne({ kind: 'rss' }, body, { stale: 'warn' })).verdict, 'HELD', body);
  }
});

test('a well-formed feed with a declaration, CDATA and attributes passes', async () => {
  const body = `<?xml version="1.0"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
    <atom:link href="https://x.invalid/?a=1&amp;b=2" rel="self"/><!-- note -->
    <title><![CDATA[A & <b>]]></title><pubDate>Mon, 21 Dec 2026 12:00:00 +0000</pubDate></channel></rss>\n`;
  assert.equal((await probeOne({ kind: 'rss' }, body)).verdict, 'PASS');
});

test('the production deploy gates before upload and rehearsals cannot publish', async () => {
  const yml = await readFile(path.join(HERE, '../../../.github/workflows/deploy.yml'), 'utf8');
  const order = ['article-queue.py copy-public', 'Gate the Pages artifact', 'actions/upload-pages-artifact'].map((s) => yml.indexOf(s));
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2]);
  assert.match(yml, /skip_gate:\n(.*\n){1,3}\s+default: false/);
  assert.match(yml, /group: \$\{\{ github\.ref == 'refs\/heads\/main' && inputs\.gate_probe != 'broken' && 'pages'/);
  assert.match(yml, /\n {2}deploy:\n {4}if: github\.ref == 'refs\/heads\/main' && inputs\.gate_probe != 'broken'/);
});
