import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const destination = resolve(process.argv[2] ?? resolve(homedir(), 'Rooms OS/revenue-stream/x-cards'));
process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const { getFrontierData } = await tsImport('../src/data/frontier-data.ts', import.meta.url);
const { DEFAULT_WORKLOAD, formatDate, getLeaders, getPoints, monthlyCost, usd } =
  await tsImport('../src/lib/frontier.ts', import.meta.url);
const { cardFrame, frontierCard, orange, svgText } =
  await tsImport('../src/lib/frontier-card.ts', import.meta.url);

const { getWhichModelData } = await tsImport('../src/data/which-model-data.ts', import.meta.url);
const { blendedLabel, rankTask, scoreLabel, VALUE_PRICE_CEILING } = await tsImport('../src/lib/which-model.ts', import.meta.url);
const { whichModelCard } = await tsImport('../src/lib/which-model-card.ts', import.meta.url);

const { snapshot, models, historicOpus, speedAudit } = getFrontierData();
const cost = getPoints(models, 'cost', DEFAULT_WORKLOAD, 'all');
const speed = models.flatMap((model) => model.speed ? [{ model, x: model.speed.value }] : [])
  .sort((a, b) => b.x - a.x || a.model.name.localeCompare(b.model.name));
const date = formatDate(snapshot);
const names = {
  pareto: '01-pareto-frontier',
  prices: '02-price-collapse',
  speed: '03-speed-kings',
  objective: '04-objective-task-winners',
};
const list = new Intl.NumberFormat('en-GB');
const money = (value) => usd(Number(value.toFixed(4)));
const drafts = [];
const assets = new Map();

function draft(card, visualHook, text) {
  if ([...text].length >= 280) throw new Error(`Draft for ${card} is too long. Shorten its source template.`);
  drafts.push({ status: 'draft', card: `${card}.svg`, visualHook, text });
}

if (cost.length) {
  const leaders = getLeaders(cost, 'cost');
  const best = [...cost].sort((a, b) => b.y - a.y || a.x - b.x)[0];
  const cheapest = leaders[0];
  const expensive = [...cost].sort((a, b) => b.x - a.x)[0];
  assets.set(names.pareto, frontierCard(cost, 'cost', snapshot, 'All model weights', '80% input / 20% output'));
  draft(names.pareto, `${cheapest.model.name} at ${money(cheapest.x)} per 1M tokens`,
    `${leaders.length} of ${cost.length} evaluated models made the price–intelligence frontier. ${cheapest.model.name} starts it at ${money(cheapest.x)} per million tokens, using an 80% input mix and recorded provider rates.`);
  const saving = 12 * (monthlyCost(expensive.model.price, DEFAULT_WORKLOAD) - monthlyCost(cheapest.model.price, DEFAULT_WORKLOAD));
  draft(names.pareto, `${money(saving)} a year between the endpoints`,
    `At 200M input and 50M output tokens a month, the recorded API rates for ${expensive.model.name} and ${cheapest.model.name} are ${money(saving)} apart per year. Their AIRH composite scores are ${expensive.y} and ${cheapest.y}.`);
  draft(names.pareto, `${best.y}/100 on the evaluated composite`,
    `${best.model.name} leads this AIRH snapshot with ${best.y}/100 on our evaluated composite, based on ${Object.keys(best.model.scores).length} sourced benchmark results. On an 80% input mix, its recorded rate is ${money(best.x)} per million tokens.`);
} else {
  assets.set(names.pareto, cardFrame('Model intelligence & value', 'The price frontier',
    'No evaluated model has a usable provider list rate in this snapshot.',
    svgText(70, 495, 'Awaiting comparable evidence', 58, orange), `Cache ${date}`));
  draft(names.pareto, 'Evidence before rankings', `The ${date} AIRH snapshot has no model with both a publishable composite and a usable provider list rate.`);
  draft(names.pareto, 'Two benchmark results to qualify', 'The AIRH composite requires two source-backed benchmark results. The price frontier also needs a provider list rate for the same model.');
  draft(names.pareto, 'Price changes with token mix', 'AIRH uses separate input and output rates. The same model can cost a different amount per million tokens depending on how much your workload asks it to write.');
}

if (historicOpus) {
  const { date: observed, rows } = historicOpus;
  const prices = rows.map(({ input, output }) => .8 * input + .2 * output);
  const decline = 100 * (1 - prices.at(-1) / prices[0]);
  const headline = decline > 0 ? `Opus cost fell ${Math.round(decline)}% across generations` : 'What each Opus generation cost';
  const bars = rows.map((row, i) => {
    const y = 307 + i * 141;
    const width = 790 * prices[i] / Math.max(...prices);
    return svgText(72, y + 29, row.name, 34)
      + svgText(73, y + 65, row.released ? formatDate(row.released) : 'Release date unavailable', 24, '#cbb9a5')
      + `<rect x="484" y="${y}" width="790" height="60" rx="7" fill="#392b23"/><rect x="484" y="${y}" width="${width}" height="60" rx="7" fill="${orange}" opacity="${i === 0 ? '1' : '.79'}"/>`
      + svgText(1310, y + 42, money(prices[i]), 37, '#f6efe4', 'font-weight="700"');
  }).join('');
  assets.set(names.prices, cardFrame('API pricing history', headline,
    'USD per 1M tokens · 80% input / 20% output · Model release order', bars,
    `Anthropic list rates for all three models recorded on ${formatDate(observed)} · AIRH price history`));
  draft(names.prices, `${money(prices[0])} → ${money(prices.at(-1))} per million tokens`,
    `${rows[0].name} and ${rows.at(-1).name} went from ${money(prices[0])} to ${money(prices.at(-1))} per million tokens on an 80% input mix. Both prices come from the same Anthropic list-rate snapshot on ${formatDate(observed)}.`);
} else {
  assets.set(names.prices, cardFrame('API pricing history', 'The Opus price comparison',
    'The cache has no shared pricing date for all three generations.',
    svgText(70, 495, 'Awaiting a comparable snapshot', 58, orange), `AIRH price history · Cache ${date}`));
  draft(names.prices, 'One date for all three rates', 'To compare Opus prices across generations, the AIRH card needs one provider price snapshot covering all three models.');
}

if (speed.length) {
  const fastest = speed[0];
  const top = speed.slice(0, 5);
  const bars = top.map((point, i) => {
    const y = 286 + i * 94;
    return svgText(72, y + 36, point.model.name, 27)
      + `<rect x="535" y="${y}" width="${770 * point.x / fastest.x}" height="44" rx="6" fill="${point.model.colour}"/>`
      + svgText(1340, y + 34, `${point.x} tok/s`, 28)
      + svgText(535, y + 70, `${point.model.speed.ttftMs} ms to first text · ${formatDate(point.model.speed.date)}`, 19, '#cbb9a5');
  }).join('');
  assets.set(names.speed, cardFrame('Output speed', 'The fastest in our API probe',
    `Top ${top.length} of ${speed.length} models probed directly in the last 30 days`, bars,
    'AI Resource Hub · 60-token cap · One observation per model'));
  draft(names.speed, `${fastest.x} output tokens per second`,
    `${fastest.model.name} recorded ${fastest.x} output tokens per second in the fastest dated observation shown on the AIRH card. Our direct API probe on ${formatDate(fastest.model.speed.date)} measured ${fastest.model.speed.ttftMs} ms to first text.`);
} else {
  assets.set(names.speed, cardFrame('Output speed · evidence check', 'Speed rankings need evidence',
    'The AI Resource Hub cache has no recent direct API measurements.',
    svgText(70, 495, list.format(speedAudit.cached), 152, '#f6efe4', 'font-weight="700"')
      + svgText(76, 566, 'first-party observations', 37, '#cbb9a5')
      + '<path d="M847 354V618" stroke="#6c5344" stroke-width="2"/>'
      + svgText(925, 495, '0', 152, orange, 'font-weight="700"')
      + svgText(930, 566, 'models with a recent result', 31, '#cbb9a5'),
    `AI Resource Hub · Cache ${date} · 30-day evidence window`));
  draft(names.speed, `0 recent first-party speed results`,
    'The AI Resource Hub speed comparison is waiting for recent direct API measurements.');
}

const objective = getWhichModelData();
const evidenceTask = {
  ...objective.tasks.at(-1),
  id: 'independent',
  benchmarks: objective.tasks.at(-1).benchmarks.map((benchmark) => ({
    ...benchmark, results: benchmark.results.filter(({ independent }) => independent),
  })),
};
const benchmarks = rankTask(evidenceTask, 'all').benchmarks;
const showcase = ['swe-bench-verified', 'duellab-gamebench-2', 'gpqa-diamond', 'frontiermath-tier-4-v2', 'simpleqa-verified'];
const objectiveRows = showcase.map((id) => {
  const { benchmark, leaders } = benchmarks.find((entry) => entry.benchmark.id === id) ?? {};
  const leader = leaders?.[0];
  if (!leader) throw new Error(`Objective share card needs a verified result for ${id}.`);
  return {
    title: benchmark.name,
    model: leaders.length > 1 ? `${leader.model.name} + ${leaders.length - 1} tied` : leader.model.name,
    detail: `${scoreLabel(leader, benchmark)} · ${leader.source}`,
  };
});

const value = rankTask(objective.tasks.find(({ id }) => id === 'value'), 'all').rankings
  .find(({ model }) => model.price && model.price.blended <= VALUE_PRICE_CEILING);
if (!value) throw new Error('Objective share card needs a verified value pick with a cached API price.');
objectiveRows.push({
  title: 'Best value pick · verified evidence',
  model: value.model.name,
  detail: `${scoreLabel(value.best.result, value.best.benchmark)} ${value.best.benchmark.name} · ${value.best.result.source} · ${blendedLabel(value.model.price)}`,
});

assets.set(names.objective, whichModelCard('Objective benchmark leaders',
  `${objective.excludedCount} preference and judge scores removed, including LM Arena`, objectiveRows,
  'Epoch AI and DuelLab · CC BY 4.0 · Exact runs and prices at the link below'));
draft(names.objective, 'Objective benchmark leaders',
  'We stripped out LM Arena and four other preference or judge benchmarks. Here are five benchmark leaders and one value pick, all backed by Epoch AI or DuelLab. Compare the scores and check the run settings. https://theairesourcehub.com/which-model/');

let sharp;
try {
  ({ default: sharp } = await import('sharp'));
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  console.warn('PNG rendering is unavailable. Install the repository dependencies to generate PNGs.');
}
await mkdir(destination, { recursive: true });
for (const [name, markup] of assets) {
  const png = sharp ? await sharp(Buffer.from(markup)).png().toBuffer() : null;
  await writeFile(resolve(destination, `${name}.svg`), markup);
  if (png) await writeFile(resolve(destination, `${name}.png`), png);
  console.log(`Generated ${name}.svg${png ? ' and .png' : ''}`);
}
await writeFile(resolve(destination, 'draft-posts.json'), JSON.stringify({
  cacheDate: snapshot, posts: drafts,
}, null, 2) + '\n');
console.log(`Generated draft-posts.json with ${drafts.length} draft hooks`);
