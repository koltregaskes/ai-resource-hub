import { formatDate } from './frontier';
import { cardFrame, orange, svgText } from './frontier-card';
import { formatOldWarning, heldAbove, heldWarning, isOldDate, oldWarning, scoreLabel, type TaskRanking } from './which-model';

export type CardRow = {
  title: string;
  model: string;
  detail: string;
  warnings: string[];
  date?: string;
  newer?: number;
  held?: string;
};

/** One tile per test, naming that test's #1. Tests keep the task's order, closest first. */
export function cardRows(ranking: TaskRanking, now?: Date): CardRow[] {
  return ranking.benchmarks.filter(({ count }) => count > 0).map((test) => {
    const [best, ...tied] = test.leaders;
    const held = ranking.limit ? '' : heldWarning(heldAbove(test));
    return {
      title: ranking.limit ? `Best ${ranking.limit} on ${test.benchmark.name}` : `#1 on ${test.benchmark.name}`,
      model: tied.length ? `${best.model.name} + ${tied.length} tied` : best.model.name,
      detail: `${scoreLabel(best, test.benchmark)} · ${best.source} · ${formatDate(best.date.slice(0, 10))}`,
      // As on the page, unverified scores are only compared with the unrestricted list.
      warnings: [oldWarning(best, now), held].filter(Boolean),
      date: best.date,
      newer: best.newer ?? 0,
      held,
    };
  });
}

/** Recomputes age warnings on pre-serialised share-card rows when exported in the browser. */
export function refreshCardRows(rows: CardRow[], now = new Date()): CardRow[] {
  return rows.map((row) => row.date === undefined ? row : {
    ...row,
    warnings: [isOldDate(row.date, now) ? formatOldWarning(row.date, row.newer) : '', row.held ?? ''].filter(Boolean),
  });
}

/** Shrinks text to the space, then squeezes it, so a long name is never cut off. */
function fitted(x: number, y: number, width: number, text: string, max: number, fill: string, bold = false) {
  const perCharacter = bold ? 0.62 : 0.54;
  const size = Math.max(17, Math.min(max, Math.floor(width / (text.length * perCharacter))));
  const squeeze = text.length * size * perCharacter > width
    ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"` : '';
  return svgText(x, y, text, size, fill, `${bold ? 'font-weight="700"' : ''}${squeeze}`);
}

export function whichModelCard(headline: string, subtitle: string, rows: CardRow[], source: string) {
  const shown = rows.slice(0, 6);
  // Few tests get wide, tall tiles; more share two columns. Either way the card is filled.
  const columns = shown.length <= 3 ? 1 : 2;
  const lines = Math.ceil(shown.length / columns);
  const tileWidth = columns === 1 ? 1460 : 720;
  const tileHeight = Math.min(264, Math.floor((536 - (lines - 1) * 8) / lines));
  const scale = Math.min(1.45, tileHeight / 173);
  const content = shown.map(({ title, model, detail, warnings }, index) => {
    const x = 70 + index % columns * 740;
    const y = 240 + Math.floor(index / columns) * (tileHeight + 8);
    const text = (offset: number, value: string, max: number, fill: string, bold = false) =>
      fitted(x + 24, y + Math.round(offset * scale), tileWidth - 48, value, Math.round(max * scale), fill, bold);
    return `<rect x="${x}" y="${y}" width="${tileWidth}" height="${tileHeight}" rx="12" fill="#1a1613" stroke="#604b3e"/>`
      + text(32, title, 25, orange, true)
      + text(76, model, 41, '#f6efe4', true)
      + text(108, detail, 23, '#cbb9a5')
      + warnings.map((warning, line) => text(137 + line * 25, warning, 21, '#ffd479', true)).join('');
  }).join('');
  const more = rows.length > shown.length
    ? svgText(1530, 217, `+${rows.length - shown.length} more tests on the page`, 22, orange, 'text-anchor="end"') : '';
  return cardFrame('Objective task router', headline, subtitle, content + more, source, 'theairesourcehub.com/which-model/');
}
