// The Epoch caption must describe the row that is actually chosen: the best
// run inside the evidence window, not the model's best run overall.
import './lib/register-typescript.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { bestRunPerModel } = await import('./scrapers/benchmark-sources.ts');
const { BENCHMARK_EVIDENCE_MAX_AGE_DAYS } = await import('../src/data/benchmark-provenance.ts');
const caption = fs.readFileSync(new URL('../src/components/BenchmarkSourceStatus.astro', import.meta.url), 'utf8');

test('the selector can publish a low-effort rerun below an older, higher run of the same model', () => {
  const now = new Date('2026-12-29T00:00:00Z');
  const base = { modelId: 'gpt-5.2', benchmarkId: 'gpqa-diamond', source: 'Epoch AI', sourceUrl: 'https://epoch.ai/data/benchmark_data.zip#gpqa_diamond.csv', stderr: 1 };
  // Epoch's own rows for GPT-5.2 on GPQA Diamond, read 29 December 2026.
  const best = { ...base, modelVersion: 'gpt-5.2-2025-12-11_xhigh', score: 91.4, measuredAt: '2025-12-13T09:04:00.000Z' };
  const rerun = { ...base, modelVersion: 'gpt-5.2-2025-12-11_none', score: 73.23, measuredAt: '2026-07-13T17:28:07.000Z' };
  const [shown] = bestRunPerModel([best, rerun], now);
  assert.equal(shown.modelVersion, 'gpt-5.2-2025-12-11_none', 'selection rule changed: update the caption test and wording together');
  assert.ok(shown.score < best.score);
});

test('the caption states the window and warns that an older, higher run is not shown', () => {
  assert.ok(!/we show the highest score and its setting\./.test(caption), 'caption claims the highest score with no time limit');
  assert.match(caption, /last \{BENCHMARK_EVIDENCE_MAX_AGE_DAYS\} days/, 'caption does not state the evidence window');
  assert.match(caption, /older run at a higher setting is not shown/i, 'caption does not warn about hidden higher runs');
  assert.equal(BENCHMARK_EVIDENCE_MAX_AGE_DAYS, 365);
});
