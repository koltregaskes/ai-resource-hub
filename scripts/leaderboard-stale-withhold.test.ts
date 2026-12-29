import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  COMPOSITE_MEASUREMENT_MAX_AGE_DAYS,
} from '../src/data/benchmark-provenance';
import {
  MIN_EVALUATED_BENCHMARKS,
  getMetaLeaderboard,
  getWithheldCompositeModels,
} from '../src/data/hub-dashboard';
import {
  getBenchmarkScores,
  getBenchmarks,
  getRankableModelsByCategory,
} from '../src/db/pg-cache';

function expectedWithheldIds(now = Date.now()): string[] {
  const earliest = now - COMPOSITE_MEASUREMENT_MAX_AGE_DAYS * 86_400_000;
  const rankedIds = new Set(getMetaLeaderboard(Infinity).map((entry) => entry.id));
  const weightedBenchmarkIds = new Set(
    getBenchmarks()
      .filter((benchmark) => Number(benchmark.weight) > 0)
      .map((benchmark) => benchmark.id),
  );
  const scoresByModel = new Map<string, ReturnType<typeof getBenchmarkScores>>();

  for (const score of getBenchmarkScores()) {
    if (score.model_category !== 'llm') continue;
    if (!weightedBenchmarkIds.has(score.benchmark_id)) continue;
    const rows = scoresByModel.get(score.model_id) ?? [];
    rows.push(score);
    scoresByModel.set(score.model_id, rows);
  }

  return getRankableModelsByCategory('llm')
    .filter((model) => {
      if (rankedIds.has(model.id)) return false;
      const scores = scoresByModel.get(model.id) ?? [];
      const benchmarkCount = new Set(scores.map((score) => score.benchmark_id)).size;
      if (benchmarkCount < MIN_EVALUATED_BENCHMARKS) return false;
      const inWindowCount = new Set(
        scores
          .filter((score) => {
            const measuredAt = Date.parse(score.measured_at ?? '');
            return measuredAt >= earliest && measuredAt <= now;
          })
          .map((score) => score.benchmark_id),
      ).size;
      return inWindowCount < MIN_EVALUATED_BENCHMARKS;
    })
    .map((model) => model.id)
    .sort();
}

test('ranked composite rows stay inside the stated 60-day window', () => {
  const now = Date.now();
  const earliest = now - COMPOSITE_MEASUREMENT_MAX_AGE_DAYS * 86_400_000;
  const ranked = getMetaLeaderboard(Infinity);

  assert.equal(COMPOSITE_MEASUREMENT_MAX_AGE_DAYS, 60);
  assert.ok(ranked.length > 0, 'current cache should still rank in-window models');

  for (const entry of ranked) {
    const oldest = Date.parse(entry.oldestMeasurementAt ?? '');
    const latest = Date.parse(entry.latestMeasurementAt ?? '');
    assert.ok(oldest >= earliest && latest <= now, `${entry.id} ranked outside the 60-day window`);
    assert.ok(entry.benchmarkCount >= MIN_EVALUATED_BENCHMARKS);
  }
});

test('a stale model is withheld on the public leaderboard rather than silently omitted', () => {
  const expected = expectedWithheldIds();
  const withheld = getWithheldCompositeModels();
  const withheldIds = withheld.map((entry) => entry.id).sort();
  const rankedIds = new Set(getMetaLeaderboard(Infinity).map((entry) => entry.id));
  const page = readFileSync(new URL('../src/pages/leaderboard/index.astro', import.meta.url), 'utf8');

  assert.ok(expected.length > 0, 'current cache should contain at least one model outside the ranking window');
  assert.deepEqual(withheldIds, expected);

  for (const entry of withheld) {
    assert.equal(rankedIds.has(entry.id), false, `${entry.id} cannot be both ranked and withheld`);
    assert.match(entry.withholdReason, /^Withheld\./);
    assert.equal('metaScore' in entry, false);
    if (!entry.latestMeasurementAt) {
      assert.equal(
        entry.withholdReason,
        'Withheld. Measurement dates are missing or incomplete.',
        `${entry.id} has no measurement date, so it must not be labelled outside the 60-day window`,
      );
      assert.doesNotMatch(entry.withholdReason, /outside the 60-day window/);
    }
  }

  const dated = withheld.filter((entry) => entry.latestMeasurementAt);
  const undated = withheld.filter((entry) => !entry.latestMeasurementAt);
  assert.deepEqual(
    withheld.map((entry) => entry.id),
    [...dated, ...undated].map((entry) => entry.id),
    'undated withheld rows must sort after dated rows',
  );

  const staleOutsideWindow = withheld.filter((entry) => entry.inWindowBenchmarkCount === 0);
  assert.ok(staleOutsideWindow.length > 0, 'fixture should include a model whose evidence is entirely outside the window');
  assert.ok(
    staleOutsideWindow.some((entry) => entry.id === 'o1'),
    'o1 is a current cache model whose public measurements sit outside the 60-day window',
  );

  const dashboard = readFileSync(new URL('../src/data/hub-dashboard.ts', import.meta.url), 'utf8');
  assert.match(dashboard, /Withheld\. Measurement dates are missing or incomplete\./);
  assert.match(dashboard, /Number\.NEGATIVE_INFINITY/);
  assert.match(dashboard, /toNumber\(benchmark\.weight\) > 0/);

  assert.match(page, /getWithheldCompositeModels/);
  assert.match(page, /id="withheld-composite"/);
  assert.match(page, /Withheld from the evaluated composite/);
  assert.match(page, /data-withheld-model=\{model\.id\}/);

  const withheldSection = page.split('id="withheld-composite"')[1]?.split('</section>')[0] ?? '';
  assert.ok(withheldSection.length > 0, 'leaderboard page must keep a visible withheld section');
  assert.match(withheldSection, /Withheld/);
  assert.doesNotMatch(withheldSection, /metaScore/);
  assert.doesNotMatch(withheldSection, /text-\[(?:10|11)px\]/);
  assert.match(withheldSection, /text-xs/);
});
