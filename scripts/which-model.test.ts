import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { effortLabel } from '../src/data/benchmark-freshness';
import { isPubliclyVerifiedModel } from '../src/data/model-verification';
import { getModels } from '../src/db/pg-cache';
import { getWhichModelData } from '../src/data/which-model-data';
import { readCollectedBenchmarkEvidence } from './benchmark-score-evidence';
import {
  modelFilters,
  normalisedScore,
  OLD_AFTER_DAYS,
  oldWarning,
  PRICE_CEILING,
  rankTask,
  shownRows,
  sourceLinkLabel,
  VALUE_MINIMUM_SCORE,
  type RouterBenchmark,
  type RouterModel,
  type RouterResult,
} from '../src/lib/which-model';
import { cardRows, refreshCardRows } from '../src/lib/which-model-card';

function model(name: string, blended: number, open = false): RouterModel {
  return { id: name, name, provider: 'Test provider', open, price: { blended, source: 'Test rates', date: '2026-12-01' } };
}

function result(model: RouterModel, score: number, independent = true, date = '2026-12-01'): RouterResult {
  return { model, score, independent, source: 'Test source', url: 'https://example.com/result', date, note: '' };
}

function benchmark(id: string, results: RouterResult[], higher = true): RouterBenchmark {
  return { id, name: id, results, min: 0, max: 100, higher };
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

test('value and the budget filter share one price ceiling and apply per row and benchmark', () => {
  const open = model('Open', 12, true);
  const cheapStrong = model('Cheap strong', PRICE_CEILING - 0.01);
  const cheapWeak = model('Cheap weak', 4);
  const cheapVendor = model('Cheap vendor', 1);
  const atCeiling = model('At the ceiling', PRICE_CEILING);
  const task = {
    id: 'value', name: 'Value', description: '',
    benchmarks: [
      benchmark('Reasoning', [result(open, 88), result(cheapStrong, 80), result(cheapWeak, 79), result(cheapVendor, 99, false), result(atCeiling, 99)]),
      benchmark('Maths', [result(open, 40), result(cheapStrong, 35), result(cheapWeak, 98, false)]),
      benchmark('Error rate', [result(cheapStrong, 15), result(cheapWeak, 30)], false),
    ],
  };
  const names = (filter: 'all' | 'budget' | 'open') =>
    rankTask(task, filter).benchmarks.map(({ ranked }) => ranked.map(({ result }) => result.model.id));
  assert.deepEqual(names('all'), [[open.id, cheapStrong.id], [open.id], [cheapStrong.id]]);
  assert.deepEqual(names('budget'), [[cheapStrong.id], [], [cheapStrong.id]]);
  assert.deepEqual(names('open'), [[open.id], [open.id], []]);

  const realValue = getWhichModelData().tasks.find(({ id }) => id === 'value')!;
  for (const { benchmark: bench, ranked } of rankTask(realValue, 'all').benchmarks) {
    for (const { result: row } of ranked) {
      assert.ok(row.independent, `${row.model.id} on ${bench.id} must be independent`);
      assert.ok(
        row.model.open || normalisedScore(row, bench) >= VALUE_MINIMUM_SCORE,
        `${row.model.id} qualified on ${bench.id} with normalised score ${normalisedScore(row, bench)} < ${VALUE_MINIMUM_SCORE}`,
      );
    }
  }
});

test('old status and leader warnings recompute at display time for rows built while fresh', () => {
  const buildTime = new Date('2026-12-25T12:00:00Z');
  const displayTime = new Date('2027-04-15T00:00:00Z');
  const data = getWhichModelData(buildTime);
  const reasoning = data.tasks.find(({ id }) => id === 'reasoning')!;
  const gpqa = reasoning.benchmarks.find(({ id }) => id === 'gpqa-diamond')!;
  const nearRollover = gpqa.results.find(({ model }) => model.id === 'claude-sonnet-5.5')!;
  assert.equal(nearRollover.old, false, '87-day-old row is fresh at build time');
  assert.equal(oldWarning(nearRollover, buildTime), '');
  const recomputed = oldWarning(nearRollover, displayTime);
  assert.match(recomputed, /^This result is from Sept? 2026\. \d+ models? released since (?:has|have) no score here\.$/);

  const builtCards = cardRows(rankTask(reasoning, 'all'), buildTime);
  assert.equal(builtCards[0].warnings.some((text) => text.startsWith('This result is from ')), false);
  const agedCards = refreshCardRows(builtCards, displayTime);
  assert.ok(agedCards[0].warnings.some((text) => /^This result is from [A-Z][a-z]{2,3} 2026\./.test(text)));
});

test('mobile stylesheet keeps the cross-test caution visible at 390 px', () => {
  const css = readFileSync('src/styles/which-model.css', 'utf8');
  for (const rule of css.matchAll(/([^{}]+)\{([^{}]*display\s*:\s*none[^{}]*)\}/g)) {
    const selectors = rule[1];
    assert.equal(
      selectors.includes('.router-caution'),
      false,
      `which-model.css must not hide .router-caution: ${selectors.trim()} { ${rule[2].trim()} }`,
    );
  }
});

test('missing or malformed benchmark_live_evidence.json degrades cleanly without crashing the build', () => {
  const repoRoot = process.cwd();
  const loaderUrl = path.resolve(repoRoot, 'src/data/which-model-data.ts');

  function runInFixture(mode: 'missing' | 'invalid-json' | 'non-array') {
    const dir = mkdtempSync(path.join(tmpdir(), `airh-which-model-${mode}-`));
    mkdirSync(path.join(dir, 'data', 'pg-cache'), { recursive: true });
    mkdirSync(path.join(dir, 'public', 'data'), { recursive: true });
    for (const name of ['models.json', 'benchmarks.json', 'benchmark_scores.json']) {
      symlinkSync(path.join(repoRoot, 'data', 'pg-cache', name), path.join(dir, 'data', 'pg-cache', name));
    }
    symlinkSync(
      path.join(repoRoot, 'public', 'data', 'benchmarks-latest.json'),
      path.join(dir, 'public', 'data', 'benchmarks-latest.json'),
    );
    const target = path.join(dir, 'data', 'pg-cache', 'benchmark_live_evidence.json');
    if (mode === 'invalid-json') writeFileSync(target, '{broken json', 'utf8');
    if (mode === 'non-array') writeFileSync(target, '{"not":"an array"}', 'utf8');

    const probe = spawnSync(
      process.execPath,
      [
        '--import',
        path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs'),
        '--input-type=module',
        '-e',
        `import { getWhichModelData } from ${JSON.stringify(loaderUrl)};
         const out = getWhichModelData();
         console.log(JSON.stringify({
           tasks: out.tasks.length,
           unavailable: Boolean(out.liveEvidenceUnavailable),
           error: out.liveEvidenceError ?? null,
         }));`,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
    assert.equal(probe.status, 0, `${mode} fixture crashed getWhichModelData(): ${probe.stderr || probe.stdout}`);
    const parsed = JSON.parse(probe.stdout.trim().split('\n').at(-1)!) as {
      tasks: number;
      unavailable: boolean;
      error: string | null;
    };
    assert.equal(parsed.tasks, 6);
    assert.equal(parsed.unavailable, true, `${mode} fixture must mark liveEvidenceUnavailable`);
    assert.match(parsed.error ?? '', /benchmark_live_evidence\.json/);
  }

  runInFixture('missing');
  runInFixture('invalid-json');
  runInFixture('non-array');

  const pageSource = readFileSync(path.resolve(repoRoot, 'src/pages/which-model.astro'), 'utf8');
  assert.match(pageSource, /data unavailable/i, 'which-model.astro should render a data-unavailable notice when live evidence fails');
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

test('malformed live rows and mixed arrays never throw and match the reported evidence status and notice', () => {
  const repoRoot = process.cwd();
  const loaderUrl = path.resolve(repoRoot, 'src/data/which-model-data.ts');
  const verifiedModels = new Set(
    getModels()
      .filter((row) => row.category === 'llm' && isPubliclyVerifiedModel(row))
      .map((row) => row.id),
  );
  const liveRows = JSON.parse(
    readFileSync(path.join(repoRoot, 'data', 'pg-cache', 'benchmark_live_evidence.json'), 'utf8'),
  ) as Array<Record<string, unknown>>;
  const validCandidates = liveRows
    .filter((row) =>
      row.benchmarkId === 'gpqa-diamond'
      && row.source === 'Epoch AI'
      && typeof row.evidenceNote === 'string'
      && row.evidenceNote.includes('CC BY 4.0')
      && typeof row.modelId === 'string'
      && verifiedModels.has(row.modelId)
      && typeof row.measuredAt === 'string')
    .sort((a, b) => String(b.measuredAt).localeCompare(String(a.measuredAt)));
  assert.ok(validCandidates.length >= 2, 'expected at least two verified Epoch AI gpqa-diamond rows');
  const validRow = validCandidates[0];
  const otherRow = validCandidates.find((row) => row.modelId !== validRow.modelId)!;
  const nowIso = new Date(Date.parse(String(validRow.measuredAt)) + 86_400_000).toISOString();

  const { evidenceNote: _omitted, ...missingNote } = otherRow;
  const malformedRows = [
    missingNote,
    { ...otherRow, evidenceNote: null },
    { ...otherRow, evidenceNote: 999 },
    { ...otherRow, source: '' },
    { ...otherRow, sourceUrl: 'not-a-valid-url' },
    { ...otherRow, measuredAt: '2025-02-30' },
    { ...otherRow, modelVersion: 42 },
    { ...otherRow, stderr: 'bad-stderr' },
  ];

  function runPayload(label: string, payload: unknown[]) {
    const dir = mkdtempSync(path.join(tmpdir(), `airh-which-model-${label}-`));
    try {
      mkdirSync(path.join(dir, 'data', 'pg-cache'), { recursive: true });
      mkdirSync(path.join(dir, 'public', 'data'), { recursive: true });
      for (const name of ['models.json', 'benchmarks.json', 'benchmark_scores.json']) {
        symlinkSync(path.join(repoRoot, 'data', 'pg-cache', name), path.join(dir, 'data', 'pg-cache', name));
      }
      symlinkSync(
        path.join(repoRoot, 'public', 'data', 'benchmarks-latest.json'),
        path.join(dir, 'public', 'data', 'benchmarks-latest.json'),
      );
      writeFileSync(path.join(dir, 'data', 'pg-cache', 'benchmark_live_evidence.json'), JSON.stringify(payload), 'utf8');

      const probe = spawnSync(
        process.execPath,
        [
          '--import',
          path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs'),
          '--input-type=module',
          '-e',
          `import { getWhichModelData } from ${JSON.stringify(loaderUrl)};
           const out = getWhichModelData(new Date(${JSON.stringify(nowIso)}));
           const gpqa = out.tasks.find((t) => t.id === 'reasoning').benchmarks.find((b) => b.id === 'gpqa-diamond');
           console.log(JSON.stringify({
             tasks: out.tasks.length,
             status: out.liveEvidenceStatus,
             unavailable: out.liveEvidenceUnavailable,
             skippedCount: out.liveEvidenceSkippedCount,
             error: out.liveEvidenceError,
             independentIds: gpqa.results.filter((r) => r.independent).map((r) => r.model.id),
           }));`,
        ],
        { cwd: dir, encoding: 'utf8' },
      );
      assert.equal(probe.status, 0, `${label} fixture crashed: ${probe.stderr || probe.stdout}`);
      return JSON.parse(probe.stdout.trim().split('\n').at(-1)!) as {
        tasks: number;
        status: string;
        unavailable: boolean;
        skippedCount: number;
        error: string | null;
        independentIds: string[];
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const allInvalid = runPayload('all-invalid', malformedRows);
  assert.equal(allInvalid.tasks, 6);
  assert.equal(allInvalid.status, 'unavailable');
  assert.equal(allInvalid.unavailable, true);
  assert.equal(allInvalid.skippedCount, malformedRows.length);
  assert.match(allInvalid.error ?? '', new RegExp(`skipped ${malformedRows.length} invalid row\\(s\\)`));
  assert.deepEqual(allInvalid.independentIds, []);

  const mixed = runPayload('mixed', [validRow, ...malformedRows]);
  assert.equal(mixed.tasks, 6);
  assert.equal(mixed.status, 'partial');
  assert.equal(mixed.unavailable, false);
  assert.equal(mixed.skippedCount, malformedRows.length);
  assert.match(mixed.error ?? '', new RegExp(`skipped ${malformedRows.length} invalid row\\(s\\)`));
  assert.deepEqual(mixed.independentIds, [String(validRow.modelId)]);

  // Verify liveEvidencePath option stays isolated from the default cache file in-process.
  const optionDir = mkdtempSync(path.join(tmpdir(), 'airh-which-model-opt-'));
  try {
    const emptyFile = path.join(optionDir, 'empty.json');
    writeFileSync(emptyFile, '[]', 'utf8');
    const emptyOut = getWhichModelData(new Date(nowIso), { liveEvidencePath: emptyFile });
    assert.equal(emptyOut.liveEvidenceStatus, 'available');
    assert.equal(emptyOut.liveEvidenceUnavailable, false);
    assert.equal(emptyOut.liveEvidenceSkippedCount, 0);
    const emptyIndep = emptyOut.tasks.find((t) => t.id === 'reasoning')!
      .benchmarks.find((b) => b.id === 'gpqa-diamond')!
      .results.filter((r) => r.independent);
    assert.deepEqual(emptyIndep, []);

    const mixedFile = path.join(optionDir, 'mixed.json');
    writeFileSync(mixedFile, JSON.stringify([validRow, missingNote]), 'utf8');
    const mixedOut = getWhichModelData(new Date(nowIso), { liveEvidencePath: mixedFile });
    assert.equal(mixedOut.liveEvidenceStatus, 'partial');
    assert.equal(mixedOut.liveEvidenceUnavailable, false);
    assert.equal(mixedOut.liveEvidenceSkippedCount, 1);
    const mixedIndep = mixedOut.tasks.find((t) => t.id === 'reasoning')!
      .benchmarks.find((b) => b.id === 'gpqa-diamond')!
      .results.filter((r) => r.independent)
      .map((r) => r.model.id);
    assert.deepEqual(mixedIndep, [String(validRow.modelId)]);
  } finally {
    rmSync(optionDir, { recursive: true, force: true });
  }

  // Verify real default data remains available with zero skipped rows.
  const realOut = getWhichModelData(new Date(nowIso));
  assert.equal(realOut.liveEvidenceStatus, 'available');
  assert.equal(realOut.liveEvidenceUnavailable, false);
  assert.equal(realOut.liveEvidenceSkippedCount, 0);
  assert.equal(realOut.liveEvidenceError, null);

  // Verify which-model.astro keeps unavailable (cached-only) and partial notices distinct.
  const pageSource = readFileSync(path.resolve(repoRoot, 'src/pages/which-model.astro'), 'utf8');
  const unavailableBlock = /\{liveEvidenceStatus === 'unavailable' && \(([\s\S]*?)\)\}/.exec(pageSource);
  assert.ok(unavailableBlock, 'which-model.astro must guard the cached-only banner on liveEvidenceStatus === "unavailable"');
  assert.match(unavailableBlock[1], /data-live-evidence-unavailable/);
  assert.match(unavailableBlock[1], /cached results only/i);

  const partialBlock = /\{liveEvidenceStatus === 'partial' && \(([\s\S]*?)\)\}/.exec(pageSource);
  assert.ok(partialBlock, 'which-model.astro must render a distinct partial-data banner on liveEvidenceStatus === "partial"');
  assert.match(partialBlock[1], /data-live-evidence-status="partial"/);
  assert.match(partialBlock[1], /skipped/i);
  assert.match(partialBlock[1], /remaining valid live results alongside reviewed cached results/i);
  assert.doesNotMatch(partialBlock[1], /cached results only/i);
  assert.doesNotMatch(partialBlock[1], /data-live-evidence-unavailable/);
});

test('warming the default lookup before the live feed becomes invalid or partial never leaks stale live rows', () => {
  const repoRoot = process.cwd();
  const loaderUrl = path.resolve(repoRoot, 'src/data/which-model-data.ts');
  const evidenceUrl = path.resolve(repoRoot, 'scripts/benchmark-score-evidence.ts');
  const verifiedModels = new Set(
    getModels()
      .filter((row) => row.category === 'llm' && isPubliclyVerifiedModel(row))
      .map((row) => row.id),
  );
  const liveRows = JSON.parse(
    readFileSync(path.join(repoRoot, 'data', 'pg-cache', 'benchmark_live_evidence.json'), 'utf8'),
  ) as Array<Record<string, unknown>>;
  const validRow = liveRows
    .filter((row) =>
      row.benchmarkId === 'gpqa-diamond'
      && row.source === 'Epoch AI'
      && typeof row.evidenceNote === 'string'
      && row.evidenceNote.includes('CC BY 4.0')
      && typeof row.modelId === 'string'
      && verifiedModels.has(row.modelId)
      && typeof row.measuredAt === 'string')
    .sort((a, b) => String(b.measuredAt).localeCompare(String(a.measuredAt)))[0];
  assert.ok(validRow, 'expected a verified Epoch AI gpqa-diamond live row');
  const nowIso = new Date(Date.parse(String(validRow.measuredAt)) + 86_400_000).toISOString();

  function setupDir(label: string) {
    const dir = mkdtempSync(path.join(tmpdir(), `airh-which-model-${label}-`));
    mkdirSync(path.join(dir, 'data', 'pg-cache'), { recursive: true });
    mkdirSync(path.join(dir, 'public', 'data'), { recursive: true });
    for (const name of ['models.json', 'benchmarks.json', 'benchmark_scores.json']) {
      symlinkSync(path.join(repoRoot, 'data', 'pg-cache', name), path.join(dir, 'data', 'pg-cache', name));
    }
    symlinkSync(
      path.join(repoRoot, 'public', 'data', 'benchmarks-latest.json'),
      path.join(dir, 'public', 'data', 'benchmarks-latest.json'),
    );
    return dir;
  }

  function runScript(cwd: string, script: string) {
    const probe = spawnSync(
      process.execPath,
      [
        '--import',
        path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'loader.mjs'),
        '--input-type=module',
        '-e',
        script,
      ],
      { cwd, encoding: 'utf8' },
    );
    assert.equal(probe.status, 0, `probe failed: ${probe.stderr || probe.stdout}`);
    return JSON.parse(probe.stdout.trim().split('\n').at(-1)!);
  }

  const summaryHelper = `
    function summarise(out) {
      const pairs = new Set();
      const modelSources = new Set();
      const allKeys = new Set();
      for (const task of out.tasks) {
        for (const bench of task.benchmarks) {
          for (const res of bench.results) {
            allKeys.add(bench.id + '|' + res.model.id + '|' + res.source + '|' + res.score);
            if (res.independent) {
              pairs.add(bench.id + '|' + res.model.id + '|' + res.source);
              modelSources.add(res.model.id + '|' + res.source);
            }
          }
        }
      }
      return {
        status: out.liveEvidenceStatus,
        unavailable: out.liveEvidenceUnavailable,
        skippedCount: out.liveEvidenceSkippedCount,
        independentPairs: [...pairs].sort(),
        independentModelSources: [...modelSources].sort(),
        allKeys: [...allKeys].sort(),
        sources: out.sources.map((s) => s.id).sort(),
        heldBack: out.tasks.flatMap((t) => t.benchmarks.map((b) => b.id + ':' + b.heldBack.length)).sort(),
      };
    }
  `;

  // Cold baseline with [null].
  const coldDir = setupDir('cold-null');
  let coldNull: { status: string; unavailable: boolean; skippedCount: number; independentPairs: string[]; allKeys: string[]; sources: string[]; heldBack: string[] };
  let coldPartial: { status: string; unavailable: boolean; skippedCount: number; independentPairs: string[]; allKeys: string[]; sources: string[]; heldBack: string[] };
  try {
    writeFileSync(path.join(coldDir, 'data', 'pg-cache', 'benchmark_live_evidence.json'), '[null]', 'utf8');
    coldNull = runScript(
      coldDir,
      `import { getWhichModelData } from ${JSON.stringify(loaderUrl)};
       ${summaryHelper}
       console.log(JSON.stringify(summarise(getWhichModelData(new Date(${JSON.stringify(nowIso)})))));`,
    );
  } finally {
    rmSync(coldDir, { recursive: true, force: true });
  }

  const coldPartialDir = setupDir('cold-partial');
  try {
    writeFileSync(path.join(coldPartialDir, 'data', 'pg-cache', 'benchmark_live_evidence.json'), JSON.stringify([validRow, null]), 'utf8');
    coldPartial = runScript(
      coldPartialDir,
      `import { getWhichModelData } from ${JSON.stringify(loaderUrl)};
       ${summaryHelper}
       console.log(JSON.stringify(summarise(getWhichModelData(new Date(${JSON.stringify(nowIso)})))));`,
    );
  } finally {
    rmSync(coldPartialDir, { recursive: true, force: true });
  }

  // Same-process warm -> [null] -> [validRow, null] with default liveEvidencePath (undefined).
  const warmDir = setupDir('warm-default');
  try {
    copyFileSync(
      path.join(repoRoot, 'data', 'pg-cache', 'benchmark_live_evidence.json'),
      path.join(warmDir, 'data', 'pg-cache', 'benchmark_live_evidence.json'),
    );
    const result = runScript(
      warmDir,
      `import { writeFileSync } from 'node:fs';
       import { getWhichModelData } from ${JSON.stringify(loaderUrl)};
       import { findVerifiedBenchmarkScoreEvidence } from ${JSON.stringify(evidenceUrl)};
       ${summaryHelper}
       const now = new Date(${JSON.stringify(nowIso)});
       // Warm both the router and the shared module-level lookup.
       const warmed = summarise(getWhichModelData(now));
       findVerifiedBenchmarkScoreEvidence({
         model_id: ${JSON.stringify(validRow.modelId)},
         benchmark_id: ${JSON.stringify(validRow.benchmarkId)},
         score: ${JSON.stringify(validRow.score)},
         source: ${JSON.stringify(validRow.source)},
         source_url: ${JSON.stringify(validRow.sourceUrl)},
         measured_at: ${JSON.stringify(validRow.measuredAt)},
       });
       writeFileSync('data/pg-cache/benchmark_live_evidence.json', '[null]', 'utf8');
       const afterNull = summarise(getWhichModelData(now));
       writeFileSync('data/pg-cache/benchmark_live_evidence.json', ${JSON.stringify(JSON.stringify([validRow, null]))}, 'utf8');
       const afterPartial = summarise(getWhichModelData(now));
       console.log(JSON.stringify({ warmed, afterNull, afterPartial }));`,
    ) as {
      warmed: { status: string; independentPairs: string[]; independentModelSources: string[] };
      afterNull: { status: string; unavailable: boolean; skippedCount: number; independentPairs: string[]; independentModelSources: string[]; allKeys: string[]; sources: string[]; heldBack: string[] };
      afterPartial: { status: string; unavailable: boolean; skippedCount: number; independentPairs: string[]; independentModelSources: string[]; allKeys: string[]; sources: string[]; heldBack: string[] };
    };

    assert.equal(result.warmed.status, 'available');
    assert.ok(result.warmed.independentPairs.length > 10, 'expected warmed run to include live independent scores');

    assert.equal(result.afterNull.status, 'unavailable');
    assert.equal(result.afterNull.unavailable, true);
    assert.equal(result.afterNull.skippedCount, 1);
    assert.equal(
      result.afterNull.independentModelSources.length,
      0,
      `expected 0 leaked independent model/source pairs after [null], got ${result.afterNull.independentModelSources.length}`,
    );
    assert.deepEqual(result.afterNull.independentPairs, []);
    assert.deepEqual(result.afterNull.allKeys, coldNull.allKeys);
    assert.deepEqual(result.afterNull.sources, coldNull.sources);
    assert.deepEqual(result.afterNull.heldBack, coldNull.heldBack);

    assert.equal(result.afterPartial.status, 'partial');
    assert.equal(result.afterPartial.unavailable, false);
    assert.equal(result.afterPartial.skippedCount, 1);
    assert.deepEqual(result.afterPartial.independentPairs, coldPartial.independentPairs);
    assert.deepEqual(result.afterPartial.allKeys, coldPartial.allKeys);
    assert.deepEqual(result.afterPartial.sources, coldPartial.sources);
    assert.deepEqual(result.afterPartial.heldBack, coldPartial.heldBack);
  } finally {
    rmSync(warmDir, { recursive: true, force: true });
  }
});

test('partial-data notice does not claim live results are displayed when admission excludes the only surviving row', () => {
  const repoRoot = process.cwd();
  const evidenceUrl = path.resolve(repoRoot, 'scripts/benchmark-score-evidence.ts');
  const verifiedModels = new Set(
    getModels()
      .filter((row) => row.category === 'llm' && isPubliclyVerifiedModel(row))
      .map((row) => row.id),
  );
  const validRow = JSON.parse(readFileSync(path.resolve(repoRoot, 'data/pg-cache/benchmark_live_evidence.json'), 'utf8'))
    .find((row: Record<string, unknown>) => row.source === 'Epoch AI' && row.benchmarkId === 'gpqa-diamond' && verifiedModels.has(String(row.modelId)));
  assert.ok(validRow, 'expected at least one verified Epoch AI GPQA Diamond live row');
  const nowIso = new Date(Date.parse(String(validRow.measuredAt)) + 86_400_000).toISOString();

  const unlicensedRow = {
    ...validRow,
    evidenceNote: 'Epoch AI benchmark run; licence metadata pending review.',
  };

  const optionDir = mkdtempSync(path.join(tmpdir(), 'airh-which-model-f5-'));
  try {
    const admittedFile = path.join(optionDir, 'admitted-partial.json');
    const excludedFile = path.join(optionDir, 'excluded-partial.json');
    writeFileSync(admittedFile, JSON.stringify([validRow, null]), 'utf8');
    writeFileSync(excludedFile, JSON.stringify([unlicensedRow, null]), 'utf8');

    const admittedOut = getWhichModelData(new Date(nowIso), { liveEvidencePath: admittedFile });
    const excludedOut = getWhichModelData(new Date(nowIso), { liveEvidencePath: excludedFile });

    const admittedIndep = admittedOut.tasks.flatMap((t) => t.benchmarks.flatMap((b) => b.results.filter((r) => r.independent)));
    const excludedIndep = excludedOut.tasks.flatMap((t) => t.benchmarks.flatMap((b) => b.results.filter((r) => r.independent)));

    assert.equal(admittedOut.liveEvidenceStatus, 'partial');
    assert.equal(admittedOut.liveEvidenceSkippedCount, 1);
    assert.ok(admittedIndep.length > 0, 'control fixture with CC BY 4.0 note must rank live results');

    assert.equal(excludedOut.liveEvidenceStatus, 'partial');
    assert.equal(excludedOut.liveEvidenceSkippedCount, 1);
    assert.equal(excludedIndep.length, 0, 'well-formed row lacking CC BY 4.0 marker must be excluded from ranking');

    // Also confirm readCollectedBenchmarkEvidence keeps the unlicensed row structurally valid (only null skipped).
    const parsed = readCollectedBenchmarkEvidence(excludedFile);
    assert.equal(parsed.status, 'partial');
    assert.equal(parsed.skippedCount, 1);
    assert.equal(parsed.rows.length, 1);

    // Render the exact partial-data notice expression from src/pages/which-model.astro.
    const pageSource = readFileSync(path.resolve(repoRoot, 'src/pages/which-model.astro'), 'utf8');
    const partialBlock = /\{liveEvidenceStatus === 'partial' && \(([\s\S]*?)\)\}/.exec(pageSource);
    if (!partialBlock) throw new Error('expected partial-data warning block in which-model.astro');
    const pTextMatch = /<p[^>]*>([\s\S]*?)<\/p>/.exec(partialBlock[1]);
    if (!pTextMatch) throw new Error('expected <p> notice inside partial-data warning block');

    const renderNotice = (data: Record<string, unknown>) => {
      const expr = '`' + pTextMatch[1].trim().replace(/\{([^}]+)\}/g, '${$1}') + '`';
      const fn = new Function('liveEvidenceSkippedCount', 'liveEvidenceAdmittedCount', `return ${expr};`);
      return String(fn(data.liveEvidenceSkippedCount, data.liveEvidenceAdmittedCount));
    };

    const admittedNotice = renderNotice(admittedOut as unknown as Record<string, unknown>);
    assert.match(admittedNotice, /1 invalid row/i);
    assert.match(admittedNotice, /Showing the remaining valid live results alongside reviewed cached results/i);

    const excludedNotice = renderNotice(excludedOut as unknown as Record<string, unknown>);
    assert.match(excludedNotice, /1 invalid row/i);
    assert.doesNotMatch(excludedNotice, /Showing the remaining valid live results/i);
    assert.doesNotMatch(excludedNotice, /remaining valid live results alongside/i);
    assert.equal(
      (excludedOut as unknown as { liveEvidenceAdmittedCount?: number }).liveEvidenceAdmittedCount,
      0,
    );
  } finally {
    rmSync(optionDir, { recursive: true, force: true });
  }
});
