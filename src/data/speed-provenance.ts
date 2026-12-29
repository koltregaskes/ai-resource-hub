import { existsSync, readFileSync } from 'node:fs';
import { isBlockedSource } from './source-policy';

export const SPEED_PROBE_SOURCE = 'llm-bench (OpenRouter)';
export const SPEED_PROBE_MAX_AGE_MS = 6 * 3_600_000;

export function isCurrentSpeedProbe(measuredAt: string | null, now = Date.now()): boolean {
  const measured = Date.parse(measuredAt ?? '');
  return measured <= now && measured >= now - SPEED_PROBE_MAX_AGE_MS;
}

export const SPEED_PROBE_EXPORT = 'public/data/speed-probes.json';

export type SpeedProbe = {
  modelId: string;
  modelName: string;
  speed: number;
  ttft: number;
  sourceUrl: string;
  measuredAt: string;
};

export function getRecentSpeedProbes(): SpeedProbe[] {
  if (!existsSync(SPEED_PROBE_EXPORT)) return [];
  const { rows }: { rows: SpeedProbe[] } = JSON.parse(readFileSync(SPEED_PROBE_EXPORT, 'utf8'));
  return rows.filter((row) => isCurrentSpeedProbe(row.measuredAt) && !isBlockedSource(SPEED_PROBE_SOURCE, row.sourceUrl));
}
