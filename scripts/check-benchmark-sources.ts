#!/usr/bin/env npx tsx
/** Fails the hourly run, after publishing, when a benchmark source has stopped. */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import {
  COLLECTED_BENCHMARK_SOURCES, lastSuccessfulCheck, sourceHasStopped, type BenchmarkFreshnessFile,
} from '../src/data/benchmark-freshness';

export const MAX_HOURS_WITHOUT_SUCCESS = 24;

export function stoppedBenchmarkSources(file: BenchmarkFreshnessFile | null, now: Date): string[] {
  return COLLECTED_BENCHMARK_SOURCES.flatMap(({ id, name }) => {
    const last = lastSuccessfulCheck(file, id);
    return sourceHasStopped(last, now, MAX_HOURS_WITHOUT_SUCCESS)
      ? [`${name} has not been read successfully for over ${MAX_HOURS_WITHOUT_SUCCESS} hours (last: ${last ?? 'never recorded'}).`]
      : [];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const latest = 'public/data/benchmarks-latest.json';
  const file = fs.existsSync(latest) ? JSON.parse(fs.readFileSync(latest, 'utf8')) as BenchmarkFreshnessFile : null;
  const stopped = stoppedBenchmarkSources(file, new Date());
  for (const message of stopped) console.log(`::error title=Benchmark source stopped::${message}`);
  if (stopped.length) process.exitCode = 1;
  else console.log('All collected benchmark sources are current.');
}
