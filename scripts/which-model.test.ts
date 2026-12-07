import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankTask, type RouterBenchmark, type RouterModel, type RouterResult } from '../src/lib/which-model';

function model(name: string, blended: number, open = false): RouterModel {
  return { id: name, name, provider: 'Test provider', open, price: { blended, source: 'Test rates', date: '2026-12-01' } };
}

function result(model: RouterModel, score: number, independent = true): RouterResult {
  return { model, score, independent, source: 'Test source', url: 'https://example.com/result', date: '2026-12-01', note: '' };
}

function benchmark(id: string, results: RouterResult[]): RouterBenchmark {
  return { id, name: id, results, min: 0, max: 100, higher: true };
}

test('a stronger independent result outranks a weaker model with broader coverage', () => {
  const broad = model('Broad', 2);
  const sweLeader = model('Repository leader', 7);
  const gamesLeader = model('Game leader', 8);
  const vendor = model('Vendor only', 1);
  const task = {
    id: 'software', name: 'Software', description: '',
    benchmarks: [
      benchmark('SWE-bench Verified', [result(broad, 64), result(sweLeader, 83.5), result(vendor, 99, false)]),
      benchmark('GameBench 2', [result(broad, 65), result(gamesLeader, 95)]),
    ],
  };
  const { rankings, benchmarks } = rankTask(task, 'all');
  assert.deepEqual(rankings.map((entry) => entry.model.id), [gamesLeader.id, sweLeader.id, broad.id, vendor.id]);
  assert.equal(rankings[0].best.benchmark.name, 'GameBench 2');
  assert.equal(rankings[0].evidence.length, 1);
  assert.equal(rankings[2].evidence.length, 2);
  assert.equal(benchmarks[0].leaders[0].model.id, sweLeader.id);
});

test('value requires verified open-weight evidence or an independently strong score at or below $6/1M', () => {
  const open = model('Open', 12, true);
  const cheapStrong = model('Cheap strong', 6);
  const cheapWeak = model('Cheap weak', 4.2);
  const cheapVendor = model('Cheap vendor', 1);
  const pricey = model('Pricey', 6.01);
  const task = {
    id: 'value', name: 'Value', description: '',
    benchmarks: [
      benchmark('Reasoning', [result(open, 88), result(cheapStrong, 80), result(cheapWeak, 79), result(cheapVendor, 99, false), result(pricey, 99)]),
      benchmark('Maths', [result(open, 40), result(cheapStrong, 50), result(cheapWeak, 98, false)]),
    ],
  };
  const all = rankTask(task, 'all');
  assert.deepEqual(all.rankings.map((entry) => entry.model.id), [open.id, cheapStrong.id]);
  assert.deepEqual(all.rankings[1].evidence.map((entry) => entry.result.score), [80, 50]);
  assert.deepEqual(rankTask(task, 'open').rankings.map((entry) => entry.model.id), [open.id]);
  assert.equal(rankTask(task, 'budget').rankings.length, 0);
});
