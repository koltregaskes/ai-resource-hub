export const SPEED_PROBE_SOURCE = 'llm-bench (OpenRouter)';
export const SPEED_PROBE_MAX_AGE_MS = 6 * 3_600_000;

export function isCurrentSpeedProbe(measuredAt: string | null, now = Date.now()): boolean {
  const measured = Date.parse(measuredAt ?? '');
  return measured <= now && measured >= now - SPEED_PROBE_MAX_AGE_MS;
}
