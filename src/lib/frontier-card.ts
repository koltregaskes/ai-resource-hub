import { formatDate, getLeaders, plotScales, usd, type FrontierMode, type FrontierPoint } from './frontier';

export const CARD_WIDTH = 1600;
export const CARD_HEIGHT = 900;
export const orange = '#ffac75';
const muted = '#cbb9a5';

export function svgText(x: number, y: number, value: string | number, size = 30, fill = '#f6efe4', attributes = '') {
  const escaped = String(value).replace(/[&<>"']/g, (char) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char] ?? char);
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" ${attributes}>${escaped}</text>`;
}

export function cardFrame(section: string, headline: string, subtitle: string, content: string, source: string, address = 'theairesourcehub.com/frontier/') {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_WIDTH} ${CARD_HEIGHT}"
    width="${CARD_WIDTH}" height="${CARD_HEIGHT}" font-family="Arial, sans-serif" role="img">
    <title>${headline.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</title>
    <defs><linearGradient id="background" x2="1" y2="1">
      <stop stop-color="#291c17"/><stop offset="1" stop-color="#131110"/>
    </linearGradient></defs>
    <rect width="1600" height="900" fill="url(#background)"/>
    <rect x="0" y="0" width="1600" height="8" fill="${orange}"/>
    ${svgText(70, 81, section.toUpperCase(), 25, orange, 'font-weight="700" letter-spacing="4"')}
    ${svgText(70, 166, headline, 69, '#f6efe4', 'font-family="Georgia, serif"')}
    ${svgText(72, 217, subtitle, 26, muted)}
    ${content}
    <path d="M70 791H1530" stroke="#6c5344"/>
    ${svgText(70, 829, source, 23, muted)}
    ${svgText(70, 866, 'THE AI RESOURCE HUB', 22, orange, 'font-weight="700" letter-spacing="2"')}
    ${svgText(1530, 866, address, 22, muted, 'text-anchor="end"')}
  </svg>`;
}

export function frontierCard(points: FrontierPoint[], mode: FrontierMode, date: string, cohort: string, workloadLabel: string) {
  const leaders = getLeaders(points, mode);
  const layout = plotScales(points, mode, 950, 422);
  const plot = [
    `<rect x="0" y="0" width="970" height="490" rx="16" fill="#191614" stroke="#60493d"/>`,
    ...layout.yTicks.map((tick) => `<path d="M${layout.left} ${layout.y(tick)}H${layout.right}" stroke="#544238"/>`
      + svgText(layout.left - 9, layout.y(tick) + 7, tick, 21, muted, 'text-anchor="end"')),
    ...layout.xTicks.map((tick) => svgText(layout.x(tick), layout.bottom + 31,
      mode === 'cost' ? usd(tick) : tick, 21, muted, 'text-anchor="middle"')),
    svgText(490, 454, mode === 'cost' ? 'USD per 1M tokens · log scale' : 'Output tokens per second', 22, muted, 'text-anchor="middle"'),
    `<polyline points="${leaders.map((point) => `${layout.x(point.x)},${layout.y(point.y)}`).join(' ')}"
      fill="none" stroke="${orange}" stroke-width="4"/>`,
    ...points.map((point) => {
      const x = layout.x(point.x), y = layout.y(point.y);
      const leader = leaders.indexOf(point);
      return `<circle cx="${x}" cy="${y}" r="${leader < 0 ? 7 : 15}" fill="${point.model.colour}" stroke="#f6efe4" stroke-width="2"/>`
        + (leader >= 0 && leader < 4 ? svgText(x, y + 6, leader + 1, 17, '#fff', 'text-anchor="middle" font-weight="700" stroke="#191614" stroke-width="3" paint-order="stroke"') : '');
    }),
  ].join('');
  const list = leaders.slice(0, 4).map((point, i) =>
    svgText(1100, 352 + i * 92, `${i + 1}  ${point.model.name.length > 28 ? point.model.name.slice(0, 27) + '…' : point.model.name}`, 26)
    + svgText(1132, 387 + i * 92, `${point.y.toFixed(1)} / 100   ·   ${mode === 'cost' ? usd(point.x) : `${point.x} tok/s`}`, 24, muted)
  ).join('');
  return cardFrame('Model intelligence & value', mode === 'cost' ? 'The price of intelligence' : 'Intelligence at speed',
    `${points.length} evaluated models · ${cohort}${mode === 'cost' ? ` · ${workloadLabel}` : ''}`,
    `<g transform="translate(70 278)">${plot}${svgText(20, -11, 'INTELLIGENCE COMPOSITE / 100', 19, muted, 'font-weight="700" letter-spacing="1"')}</g>`
      + svgText(1100, 300, 'PARETO LEADERS', 23, orange, 'font-weight="700" letter-spacing="2"') + list
      + (leaders.length > 4 ? svgText(1100, 742, `+${leaders.length - 4} more on the frontier`, 20, muted) : ''),
    `AIRH evaluated composite${mode === 'cost' ? ' + recorded provider list rates' : ' + permitted speed observations'} · Cache ${formatDate(date)}`);
}
