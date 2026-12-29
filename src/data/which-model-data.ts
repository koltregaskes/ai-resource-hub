import { existsSync, readFileSync } from 'node:fs';
import {
  findVerifiedBenchmarkScoreEvidence,
  readCollectedBenchmarkEvidence,
  type VerifiedBenchmarkScoreEvidence,
} from '../../scripts/benchmark-score-evidence';
import { getAllBenchmarkScores, getBenchmarks, getModels } from '../db/pg-cache';
import { COLLECTED_BENCHMARK_SOURCES, lastSuccessfulCheck, sourceHasStopped, type BenchmarkFreshnessFile } from './benchmark-freshness';
import { assessBenchmarkProvenance } from './benchmark-provenance';
import { isPubliclyVerifiedModel } from './model-verification';
import { isBlockedSource } from './source-policy';
import { isOldDate, PRICE_CEILING, VALUE_MINIMUM_SCORE, type RouterBenchmark, type RouterModel, type RouterResult, type RouterTask } from '../lib/which-model';

const taskDefinitions = [
  {
    id: 'software', name: 'Software Engineering',
    description: 'Repository fixes, coding challenges and hands-on software tasks.',
    tests: ['swe-bench-verified', 'aider-polyglot', 'livecodebench', 'bigcodebench', 'bfcl', 'duellab-gamebench-2'],
  },
  {
    id: 'reasoning', name: 'Hard Reasoning & Math',
    description: 'Graduate-level science questions, competition maths and research problems.',
    tests: ['gpqa-diamond', 'frontiermath-tiers-1-3-v2', 'frontiermath-tier-4-v2', 'aime-2025', 'humanitys-last-exam', 'livebench', 'ebr-bench'],
  },
  {
    id: 'factual', name: 'Factual Grounding & Citations',
    description: 'Factual accuracy and domain question answering. Check each test to see what it measures, including whether it scores citations.',
    tests: ['simpleqa-verified', 'simpleqa', 'mmlu-pro', 'finqa', 'financebench', 'medqa', 'legalbench'],
  },
  {
    id: 'agents', name: 'Agentic Tool Use',
    description: 'Function calls, web tasks and precise instruction following.',
    tests: ['gaia', 'tau-bench', 'webarena', 'bfcl', 'ifeval'],
    nearest: { id: 'software', why: 'It covers hands-on coding work. It does not test function calls or web tasks, so treat it as a clue rather than an answer.' },
  },
  {
    id: 'vision', name: 'Multimodal & Vision',
    description: 'Reasoning over images, diagrams and visual maths problems.',
    tests: ['mmmu-pro', 'mmmu', 'mathvista'],
  },
];

// Owners' pages for tests the benchmark cache has no link for.
const testHomes: Record<string, string> = {
  'tau-bench': 'https://github.com/sierra-research/tau2-bench',
  'mmmu-pro': 'https://mmmu-benchmark.github.io',
};

// The cache has no description for this one, and its name alone suggests general coding.
const testNotes: Record<string, string> = {
  'duellab-gamebench-2': 'Models write game-playing programs that compete head to head. A narrow check for general software work.',
};

const excludedTests = [
  { id: 'chatbot-arena-elo', name: 'Chatbot Arena Elo (LM Arena)' },
  { id: 'arena-hard', name: 'Arena-Hard' },
  { id: 'mt-bench', name: 'MT-Bench' },
  { id: 'wildbench-creative', name: 'WildBench Creative' },
  { id: 'creative-writing-bench', name: 'Creative Writing Bench' },
];

function independentSource(row: VerifiedBenchmarkScoreEvidence, url: URL) {
  return (row.source === 'Epoch AI' && ['epoch.ai', 'logs.epoch.ai'].includes(url.hostname))
    || (row.source === 'DuelLab' && url.hostname === 'benchmarks.duellab.org');
}

function cachedPrice(row: ReturnType<typeof getModels>[number], now: Date): RouterModel['price'] {
  const { input_price: input, output_price: output, pricing_source: source, pricing_updated: updated } = row;
  const date = updated?.slice(0, 10);
  if (!row.api_available || input == null || output == null || ![input, output].every(Number.isFinite)
    || input < 0 || output < 0 || input + output === 0 || !source || !date
    || !Number.isFinite(Date.parse(date)) || date > now.toISOString().slice(0, 10) || isBlockedSource(source)) return null;
  return { blended: (4 * input + output) / 5, source, date };
}

function readFreshnessFile(freshnessPath: string): BenchmarkFreshnessFile | null {
  if (!existsSync(freshnessPath)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(freshnessPath, 'utf8'));
    return parsed && typeof parsed === 'object' && Array.isArray((parsed as BenchmarkFreshnessFile).sources)
      ? (parsed as BenchmarkFreshnessFile)
      : null;
  } catch (cause) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    console.warn(`[which-model] Ignoring malformed benchmark freshness file ${freshnessPath}: ${detail}`);
    return null;
  }
}

// Keep the raw-score fallback strictly on reviewed cached evidence so a warmed
// or stale default live-evidence lookup can never leak into a later call.
const REVIEWED_EVIDENCE_ONLY: ReadonlyMap<string, VerifiedBenchmarkScoreEvidence> = new Map();

export function getWhichModelData(now = new Date(), options: { liveEvidencePath?: string; freshnessPath?: string } = {}) {
  const raw = getAllBenchmarkScores();
  const {
    rows: collected,
    error: liveEvidenceError,
    status: liveEvidenceStatus,
    skippedCount: liveEvidenceSkippedCount,
  } = readCollectedBenchmarkEvidence(options.liveEvidencePath);
  if (liveEvidenceError) console.warn(`[which-model] ${liveEvidenceError}`);
  const liveEvidenceUnavailable = liveEvidenceStatus === 'unavailable';

  const ids = new Set(taskDefinitions.flatMap(({ tests }) => tests));
  const excluded = excludedTests.map((test) => ({
    ...test,
    count: raw.filter((row) => row.benchmark_id === test.id).length
      + collected.filter((row) => row.benchmarkId === test.id).length,
  }));
  const definitions = new Map(getBenchmarks().filter(({ id }) => ids.has(id)).map((row) => [row.id, row]));
  const catalogue = new Map(getModels()
    .filter((row) => row.category === 'llm' && isPubliclyVerifiedModel(row))
    .map((row) => [row.id, row]));
  const results = new Map<string, Map<string, RouterResult>>();
  const liveResultKeys = new Set<string>();
  const unverified = new Set(getModels()
    .filter((row) => !isPubliclyVerifiedModel(row))
    .map((row) => row.id));
  const heldBack = new Map<string, Map<string, number>>();

  function admit(row: VerifiedBenchmarkScoreEvidence, collectedRow: boolean) {
    const benchmark = definitions.get(row.benchmarkId);
    const model = catalogue.get(row.modelId);
    if (!benchmark || (!model && !unverified.has(row.modelId)) || !Number.isFinite(row.score) || benchmark.scale_max <= benchmark.scale_min
      || row.score < benchmark.scale_min || row.score > benchmark.scale_max
      || isBlockedSource(row.source, row.sourceUrl)) return;
    const proof = assessBenchmarkProvenance({
      benchmark_id: row.benchmarkId, source_url: row.sourceUrl, measured_at: row.measuredAt,
    }, benchmark, { now });
    if (!proof.rankable || !proof.effectiveSourceUrl?.startsWith('https://')) return;
    const independent = independentSource(row, new URL(proof.effectiveSourceUrl));
    if (independent && !row.evidenceNote.includes('CC BY 4.0')) return;
    if (!model) {
      if (independent) {
        const scores = heldBack.get(benchmark.id) ?? new Map<string, number>();
        scores.set(row.modelId, row.score);
        heldBack.set(benchmark.id, scores);
      }
      return;
    }
    if (!independent && (collectedRow || (row.source !== model.provider_name && row.source !== `${model.provider_name} evaluation`))) {
      return;
    }

    const byModel = results.get(benchmark.id) ?? new Map<string, RouterResult>();
    const previous = byModel.get(model.id);
    if (previous && (Number(previous.independent) > Number(independent)
      || (previous.independent === independent && previous.date >= row.measuredAt))) return;
    byModel.set(model.id, {
      model: { id: model.id, name: model.name, provider: model.provider_name, open: [true, 1].includes(model.open_source), price: cachedPrice(model, now) },
      score: row.score, source: row.source, url: proof.effectiveSourceUrl,
      date: row.measuredAt, note: row.evidenceNote, independent,
      ...(row.modelVersion ? { modelVersion: row.modelVersion } : {}),
      ...(row.stderr != null ? { stderr: row.stderr } : {}),
    });
    results.set(benchmark.id, byModel);
    const resultKey = `${benchmark.id}|${model.id}`;
    if (collectedRow) liveResultKeys.add(resultKey);
    else liveResultKeys.delete(resultKey);
  }

  for (const row of collected) admit(row, true);
  for (const row of raw) {
    if (!ids.has(row.benchmark_id)) continue;
    const evidence = findVerifiedBenchmarkScoreEvidence(row, REVIEWED_EVIDENCE_ONLY);
    if (evidence) admit(evidence, false);
  }

  const releases = [...catalogue.values()].flatMap(({ id, released }) => released ? [{ id, released }] : []);
  for (const byModel of results.values()) {
    for (const result of byModel.values()) {
      result.old = isOldDate(result.date, now);
      // Precompute newer-model counts on every row so post-deploy rollover past 90 days stays accurate.
      result.newer = releases.filter(({ id, released }) => released > result.date.slice(0, 10) && !byModel.has(id)).length;
    }
  }

  function benchmarkFor(id: string): RouterBenchmark {
    const definition = definitions.get(id);
    const home = definition?.url ?? testHomes[id];
    return {
      id, name: definition?.name ?? id,
      about: definition?.description ?? testNotes[id],
      home: home?.startsWith('https://') && !isBlockedSource('', home) ? home : undefined,
      min: definition?.scale_min ?? 0, max: definition?.scale_max ?? 100,
      higher: Boolean(definition?.higher_is_better),
      heldBack: [...(heldBack.get(id)?.values() ?? [])],
      results: [...(results.get(id)?.values() ?? [])],
    };
  }
  const tasks: RouterTask[] = taskDefinitions.map(({ tests, ...task }) => ({ ...task, benchmarks: tests.map(benchmarkFor) }));
  tasks.push({
    id: 'value', name: 'Value & Open-Weight Picks',
    description: `Independent results across the task benchmarks. Open-weight models qualify with a verified result. Other models need a score of at least ${VALUE_MINIMUM_SCORE}/100 and a cached blended API rate under $${PRICE_CEILING}/1M.`,
    benchmarks: [...ids].map(benchmarkFor),
  });

  const admitted = [...results.values()].flatMap((rows) => [...rows.values()]);
  const latest = admitted.reduce((date, row) => row.date > date ? row.date : date, '');
  const freshness = readFreshnessFile(options.freshnessPath ?? 'public/data/benchmarks-latest.json');
  const sources = COLLECTED_BENCHMARK_SOURCES.flatMap(({ id, name }) => {
    const dates = admitted.filter((row) => row.source === name).map((row) => row.date).sort();
    if (!dates.length) return [];
    const lastLiveAt = lastSuccessfulCheck(freshness, id);
    return [{ id, name, lastLiveAt, newest: dates.at(-1)!.slice(0, 10), stopped: sourceHasStopped(lastLiveAt, now, 48) }];
  });
  return {
    tasks,
    excluded,
    excludedCount: excluded.reduce((total, row) => total + row.count, 0),
    latest,
    sources,
    liveEvidenceUnavailable,
    liveEvidenceStatus,
    liveEvidenceSkippedCount,
    liveEvidenceAdmittedCount: liveResultKeys.size,
    liveEvidenceError,
  };
}
