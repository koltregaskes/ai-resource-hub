// The input is the admitted public selection, never raw or held records.
export function postingComparison(group, rows) {
  if (group.source.id !== 'indeed' || group.kind !== 'measured' ||
      group.unit !== 'percent of Indeed job postings' || !group.rows.length) return null;

  const { period, vintage, source_url } = group.rows[0];
  const daily = (r) => r.kind === 'measured' && r.series.kind === r.kind &&
    r.series.frequency === 'daily' && r.series.averaging_window_days === 7 &&
    r.series.unit === group.unit && r.source.id === group.source.id &&
    r.series.source_id === r.source.id && r.series.id === r.version.series_id &&
    r.version.id === r.series_version_id && r.vintage === vintage && r.source_url === source_url &&
    Number.isFinite(r.value) && r.value >= 0 && r.value <= 100;

  // A single date label and a common scale are only valid for a single release.
  const validDay = (s) => /^\d{4}-\d\d-\d\d$/.test(s) && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
  if (!validDay(period) || !validDay(vintage) || period > vintage ||
      group.rows.some((r) => !daily(r) || r.period !== period)) return null;
  const yearBefore = String(Number(period.slice(0, 4)) - 1) + period.slice(4);
  const items = group.rows.map((now) => {
    const earlier = rows.filter((r) => r.series.id === now.series.id && r.period === yearBefore);
    // No substitution of a nearby date, different measure or revised method.
    const then = validDay(yearBefore) && earlier.length === 1 && daily(earlier[0]) &&
      earlier[0].series_version_id === now.series_version_id &&
      earlier[0].series.geography === now.series.geography ? earlier[0] : null;
    const change = then ? now.value - then.value : null;
    return { now, then, change };
  });
  const maximum = Math.max(...items.flatMap(({ now, then }) => [now.value, then?.value ?? 0]));
  const ceiling = Math.min(100, Math.max(5, Math.ceil(maximum / 5) * 5));
  return { period, vintage, yearBefore: validDay(yearBefore) ? yearBefore : null, items, ceiling };
}

export function pointChange(value) {
  if (value === null) return 'No match';
  if (value === 0) return '0.00';
  const sign = value < 0 ? '−' : '+';
  return sign + (Math.abs(value) < 0.005 ? '<0.01' : Math.abs(value).toFixed(2));
}
