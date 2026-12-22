import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { mkdtemp, writeFile } from 'node:fs/promises';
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
