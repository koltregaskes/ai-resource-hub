import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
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
