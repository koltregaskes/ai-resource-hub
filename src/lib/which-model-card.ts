import { cardFrame, orange, svgText } from './frontier-card';

type CardRow = { title: string; model: string; detail: string };

function labelSize(text: string, max: number) {
  return Math.min(max, Math.floor(990 / Math.max(1, text.length) * 1.55));
}

export function whichModelCard(headline: string, subtitle: string, rows: CardRow[], source: string) {
  const content = rows.map(({ title, model, detail }, index) => {
    const x = 70 + index % 2 * 740;
    const y = 253 + Math.floor(index / 2) * 176;
    return `<rect x="${x}" y="${y}" width="720" height="158" rx="12" fill="#1a1613" stroke="#604b3e"/>`
      + svgText(x + 24, y + 38, title, labelSize(title, 26), orange, 'font-weight="700"')
      + svgText(x + 24, y + 88, model, labelSize(model, 43), '#f6efe4', 'font-weight="700"')
      + svgText(x + 24, y + 128, detail, labelSize(detail, 24), '#cbb9a5');
  }).join('');
  return cardFrame('Objective task router', headline, subtitle, content, source, 'theairesourcehub.com/which-model/');
}
