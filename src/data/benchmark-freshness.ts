export function benchmarkCollectionReceipt(isLive: boolean, attemptedAt = new Date().toISOString()) {
  return {
    collectionStatus: isLive ? 'live' : 'cached',
    attemptedAt,
    sourceRetrievedAt: isLive ? attemptedAt : null,
    // Transport success alone supplies neither an exact measurement nor review evidence.
    sourceVerifiedAt: null,
  };
}

interface BenchmarkAttempt {
  scraper: string;
  finished_at?: string | null;
  started_at?: string | null;
}

function latest(values: Array<string | null | undefined>): string | null {
  const dates = values.map((value) => value ? Date.parse(value) : NaN).filter(Number.isFinite);
  return dates.length ? new Date(Math.max(...dates)).toISOString() : null;
}

// Callers supply only rows admitted by the existing exact-evidence public selector.
export function benchmarkFreshness(
  rankableRows: Array<{ measured_at?: string | null; updated_at?: string | null }>,
  attempts: BenchmarkAttempt[],
) {
  return {
    measuredAt: latest(rankableRows.map((row) => row.measured_at)),
    attemptedAt: latest(attempts.filter((row) => row.scraper.startsWith('benchmarks:'))
      .map((row) => row.finished_at ?? row.started_at)),
    sourceVerifiedAt: null,
  };
}

export type BenchmarkSourceFreshness = {
  id: string;
  status: 'live' | 'cached' | 'error';
  rows: number;
  newestMeasuredAt: string | null;
  /** Last run that read this source successfully. Only set for sources we collect. */
  lastLiveAt?: string | null;
};

export type BenchmarkFreshnessFile = ReturnType<typeof createBenchmarkFreshness>;

export const COLLECTED_BENCHMARK_SOURCES = [
  { id: 'epoch-ai', name: 'Epoch AI' },
  { id: 'duellab', name: 'DuelLab' },
  { id: 'ship-sense', name: 'Ship Sense' },
] as const;

export function lastSuccessfulCheck(file: BenchmarkFreshnessFile | null, id: string): string | null {
  const source = file?.sources.find((entry) => entry.id === id);
  if (!source) return null;
  // Files written before lastLiveAt existed only say whether that run was live.
  return source.lastLiveAt ?? (source.status === 'live' ? file!.generatedAt : null);
}

/** The effort setting encoded in a source's model version, if it states one. */
export function effortLabel(modelVersion: string | null | undefined): string | null {
  const setting = /_(none|minimal|low|medium|high|xhigh|max|default|\d+K)$/i.exec(modelVersion ?? '')?.[1];
  if (!setting) return null;
  return /^\d/.test(setting) ? `thinking budget: ${setting.toUpperCase()}` : `effort: ${setting.toLowerCase()}`;
}

/** True when a source has not been read successfully for longer than maxHours. */
export function sourceHasStopped(lastLiveAt: string | null, now: Date, maxHours: number): boolean {
  const last = Date.parse(lastLiveAt ?? '');
  return !Number.isFinite(last) || now.getTime() - last > maxHours * 3_600_000;
}

export function createBenchmarkFreshness(sources: BenchmarkSourceFreshness[], now: Date) {
  return {
    generatedAt: now.toISOString(),
    newestMeasuredAt: latest(sources.map((source) => source.newestMeasuredAt)),
    sources,
  };
}
