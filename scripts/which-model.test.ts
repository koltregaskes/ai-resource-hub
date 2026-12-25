import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { effortLabel } from '../src/data/benchmark-freshness';
import { isPubliclyVerifiedModel } from '../src/data/model-verification';
import { getModels } from '../src/db/pg-cache';
import { getWhichModelData } from '../src/data/which-model-data';
import { modelFilters, OLD_AFTER_DAYS, oldWarning, PRICE_CEILING, rankTask, shownRows, sourceLinkLabel, type RouterBenchmark, type RouterModel, type RouterResult } from '../src/lib/which-model';
import { cardRows } from '../src/lib/which-model-card';

function model(name: string, blended: number, open = false): RouterModel {
  return { id: name, name, provider: 'Test provider', open, price: { blended, source: 'Test rates', date: '2026-12-01' } };
}

function result(model: RouterModel, score: number, independent = true, date = '2026-12-01'): RouterResult {
  return { model, score, independent, source: 'Test source', url: 'https://example.com/result', date, note: '' };
}

function benchmark(id: string, results: RouterResult[]): RouterBenchmark {
  return { id, name: id, results, min: 0, max: 100, higher: true };
}

test('no list ranks across tests, and tests keep the closest first', () => {
  const broad = model('Broad', 2);
  const repository = model('Repository leader', 7);
  const games = model('Game leader', 8);
  const vendor = model('Vendor only', 1);
  const task = {
    id: 'software', name: 'Software', description: '',
    benchmarks: [
      benchmark('SWE-bench Verified', [result(broad, 64), result(repository, 83.5), result(vendor, 99, false)]),
      benchmark('GameBench 2', [result(broad, 65), result(games, 95)]),
    ],
  };
  const ranking = rankTask(task, 'all');
  assert.deepEqual(ranking.benchmarks.map((entry) => entry.benchmark.name), ['SWE-bench Verified', 'GameBench 2']);
  assert.deepEqual(ranking.benchmarks[0].ranked.map(({ rank, result }) => [rank, result.model.id]), [[1, repository.id], [2, broad.id]]);
  assert.deepEqual(ranking.benchmarks[0].reported.map(({ model }) => model.id), [vendor.id]);
  assert.deepEqual(ranking.benchmarks[1].ranked.map(({ rank, result }) => [rank, result.model.id]), [[1, games.id], [2, broad.id]]);
  assert.equal('rankings' in ranking, false);
  assert.deepEqual(cardRows(ranking).map(({ title, model }) => [title, model]),
    [['#1 on SWE-bench Verified', repository.id], ['#1 on GameBench 2', games.id]]);
});

test('on real data every ranked list holds one test and Software Engineering opens on SWE-bench', () => {
  const { tasks } = getWhichModelData();
  for (const task of tasks) {
    for (const { id } of modelFilters) {
      for (const { benchmark, ranked, reported } of rankTask(task, id).benchmarks) {
        const own = new Set(benchmark.results);
        assert.ok([...ranked.map(({ result }) => result), ...reported].every((row) => own.has(row)));
        assert.ok(ranked.length === 0 || ranked[0].rank === 1);
      }
    }
  }
  const software = rankTask(tasks[0], 'all').benchmarks.filter(({ count }) => count);
  assert.equal(software[0].benchmark.id, 'swe-bench-verified');
});

test('results older than the limit are flagged by date, whichever test they are on', () => {
  const later = new Date(Date.now() + 400 * 86_400_000);
  for (const task of getWhichModelData(later).tasks) {
    for (const { results } of task.benchmarks) assert.ok(results.every((row) => row.old));
  }
  for (const task of getWhichModelData().tasks) {
    for (const { results } of task.benchmarks) {
      for (const row of results) {
        assert.equal(row.old, Date.now() - Date.parse(row.date) > OLD_AFTER_DAYS * 86_400_000, row.date);
        assert.equal(Boolean(oldWarning(row)), Boolean(row.old));
      }
    }
  }
});

test('value and the budget filter share one price ceiling', () => {
  const open = model('Open', 12, true);
  const cheapStrong = model('Cheap strong', PRICE_CEILING - 0.01);
  const cheapWeak = model('Cheap weak', 4);
  const cheapVendor = model('Cheap vendor', 1);
  const atCeiling = model('At the ceiling', PRICE_CEILING);
  const task = {
    id: 'value', name: 'Value', description: '',
    benchmarks: [
      benchmark('Reasoning', [result(open, 88), result(cheapStrong, 80), result(cheapWeak, 79), result(cheapVendor, 99, false), result(atCeiling, 99)]),
      benchmark('Maths', [result(open, 40), result(cheapStrong, 50), result(cheapWeak, 98, false)]),
    ],
  };
  const names = (filter: 'all' | 'budget' | 'open') =>
    rankTask(task, filter).benchmarks.map(({ ranked }) => ranked.map(({ result }) => result.model.id));
  assert.deepEqual(names('all'), [[open.id, cheapStrong.id], [cheapStrong.id, open.id]]);
  assert.deepEqual(names('budget'), [[cheapStrong.id], [cheapStrong.id]]);
  assert.deepEqual(names('open'), [[open.id], [open.id]]);
});

test('every task without results still tells a visitor where to look', () => {
  const { tasks } = getWhichModelData();
  const ids = new Set(tasks.map(({ id }) => id));
  for (const task of tasks.filter((task) => rankTask(task, 'all').modelCount === 0)) {
    for (const { name, home, about } of task.benchmarks) {
      assert.match(home ?? '', /^https:\/\//, `${name} needs a page to check`);
      assert.ok(about, `${name} needs a line saying what it measures`);
    }
  }
  for (const task of tasks.filter((task) => task.nearest)) {
    assert.ok(ids.has(task.nearest!.id), `${task.name} points to a task that does not exist`);
  }
});

test('a narrowed list never calls its leader #1 on a test', () => {
  for (const task of getWhichModelData().tasks) {
    for (const { id } of modelFilters) {
      const ranking = rankTask(task, id);
      const narrowed = id !== 'all' || task.id === 'value';
      assert.equal(Boolean(ranking.limit), narrowed);
      for (const { title } of cardRows(ranking)) assert.equal(title.startsWith('#1 on '), !narrowed, title);
    }
  }
});

test('scores from unverified models are counted, never ranked', () => {
  const blocked = new Set(getModels().filter((row) => !isPubliclyVerifiedModel(row)).map(({ id }) => id));
  const cached = JSON.parse(readFileSync('data/pg-cache/benchmark_live_evidence.json', 'utf8')) as { benchmarkId: string; modelId: string }[];
  for (const benchmark of getWhichModelData().tasks[0].benchmarks) {
    assert.ok(benchmark.results.every(({ model }) => !blocked.has(model.id)));
    const unverified = new Set(cached.filter((row) => row.benchmarkId === benchmark.id && blocked.has(row.modelId)).map((row) => row.modelId));
    assert.equal((benchmark.heldBack?.length ?? 0) > 0, unverified.size > 0, `${benchmark.name} loses its held-back scores`);
  }
});

test('score ties lead with the newest run and never slice off a tied #1 leader', () => {
  const alphaOld = model('Alpha old', 3);
  const betaMid = model('Beta mid', 3);
  const gammaMid = model('Gamma mid', 3);
  const deltaNew = model('Delta new', 3);
  const runnerUp = model('Runner up', 3);
  const task = {
    id: 'reasoning', name: 'Reasoning', description: '',
    benchmarks: [
      benchmark('Lead test', [result(runnerUp, 90)]),
      benchmark('Tied secondary test', [
        result(alphaOld, 100, true, '2026-08-01'),
        result(betaMid, 100, true, '2026-10-01'),
        result(gammaMid, 100, true, '2026-11-01'),
        result(deltaNew, 100, true, '2026-12-11'),
        result(runnerUp, 97, true, '2026-12-12'),
      ]),
    ],
  };
  const ranking = rankTask(task, 'all');
  const secondary = ranking.benchmarks[1];
  assert.equal(secondary.leaders[0].model.id, deltaNew.id);
  assert.equal(shownRows(secondary, 1).length, 4);
  assert.ok(shownRows(secondary, 1).every(({ rank }) => rank === 1));
  assert.equal(cardRows(ranking)[1].model, 'Delta new + 3 tied');
});

test('dated Epoch AI scores retain their setting, standard error, data-file label and source freshness', () => {
  const data = getWhichModelData();
  const epochRows = data.tasks.flatMap(({ benchmarks }) => benchmarks.flatMap(({ results }) => results))
    .filter(({ source }) => source === 'Epoch AI');
  assert.ok(epochRows.length > 0);
  assert.ok(epochRows.some((row) => Boolean(effortLabel(row.modelVersion))));
  assert.ok(epochRows.some((row) => typeof row.stderr === 'number' && row.stderr > 0));
  assert.ok(epochRows.some((row) => row.url.includes('.zip#') && sourceLinkLabel(row) === 'Epoch AI (data file)'));
  assert.ok(epochRows.some((row) => !row.url.includes('.zip#') && sourceLinkLabel(row) === 'Epoch AI result'));
  assert.deepEqual(data.sources.map(({ id }) => id), ['epoch-ai', 'duellab']);
  const stale = getWhichModelData(new Date(Date.now() + 72 * 3_600_000));
  assert.ok(stale.sources.every(({ stopped }) => stopped));
});
