import type { getFrontierData } from '../data/frontier-data';
import { CARD_HEIGHT, CARD_WIDTH, frontierCard } from '../lib/frontier-card';
import {
  formatDate, getLeaders, getPoints, monthlyCost, plotScales, usd,
  type FrontierMode, type FrontierModel, type FrontierPoint, type WeightFilter,
} from '../lib/frontier';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(`frontier-${id}`) as T;
const { snapshot, models, definitions, defaultIds } = JSON.parse(byId('data').textContent ?? '{}') as
  Pick<ReturnType<typeof getFrontierData>, 'snapshot' | 'models' | 'definitions'> & { defaultIds: string[] };
const byModel = new Map(models.map((model) => [model.id, model]));
const weights = byId<HTMLSelectElement>('weights');
const modes = [...document.querySelectorAll<HTMLInputElement>('input[name="frontier-mode"]')];
const picks = [...document.querySelectorAll<HTMLSelectElement>('.frontier-model-select')];
const input = byId<HTMLInputElement>('input');
const output = byId<HTMLInputElement>('output');
const plot = byId('plot');
const empty = byId('empty');
const summary = byId('summary');
const legend = byId('legend');
const rail = byId('leaders');
const inspect = byId('inspect');
const add = byId<HTMLButtonElement>('add');
const download = byId<HTMLButtonElement>('download');
const downloadStatus = byId('download-status');
const workloadFeedback = byId('workload-feedback');
const results = byId('results');

let mode: FrontierMode = 'cost';
let points: FrontierPoint[] = [];
let focused: FrontierModel | undefined;
let downloading = false;

const mLabel = (mode: FrontierMode, x: number) => mode === 'cost' ? usd(x) : `${x} tok/s`;
const workload = () => input.validity.valid && output.validity.valid
  ? { input: input.valueAsNumber, output: output.valueAsNumber } : null;
const pickIds = () => picks.map((select) => select.value);
const score = (model: FrontierModel) => model.composite === null ? 'No composite' : model.composite.toFixed(1);
const labelled = (tag: 'p' | 'span' | 'strong' | 'li' | 'small' | 'h3', text: string) => {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
};
const link = (text: string, href: string) => {
  const element = document.createElement('a');
  element.textContent = text;
  element.href = href;
  return element;
};

function inspectPoint(point: FrontierPoint) {
  focused = point.model;
  const { model } = point;
  inspect.replaceChildren(
    labelled('strong', model.name),
    labelled('span', `${point.y.toFixed(1)} / 100 · ${mLabel(mode, point.x)}`),
    labelled('span', `${model.open ? 'Open-weight' : 'Proprietary'} · ${Object.keys(model.scores).length} sourced benchmark results`),
  );
  if (mode === 'cost' && model.price) {
    inspect.append(link(`Rates recorded ${formatDate(model.price.date)}`, model.price.url));
  } else if (model.speed) {
    inspect.append(labelled('span', `${model.speed.ttftMs} ms to first text · ${formatDate(model.speed.date)}`));
  }
  updatePickerOptions();
}

function updatePickerOptions() {
  const ids = pickIds();
  picks.forEach((pick) => {
    for (const option of pick.options) {
      option.disabled = Boolean(option.value && option.value !== pick.value && ids.includes(option.value));
    }
  });
  add.hidden = !focused;
  add.disabled = !focused || ids.includes(focused.id);
  add.textContent = focused && ids.includes(focused.id) ? 'In comparison'
    : ids.every(Boolean) ? 'Replace third model' : 'Add to comparison';
}

function svg(tag: string, attributes: Record<string, string | number>, text?: string) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

function drawPlot(leaders: FrontierPoint[]) {
  if (!points.length) {
    plot.replaceChildren();
    return;
  }
  // Draw at the real width: a wider viewBox shrinks the 12px labels on a 320px phone.
  const width = Math.max(180, Math.floor(plot.getBoundingClientRect().width || plot.clientWidth));
  const height = width < 480 ? 285 : 370;
  const layout = plotScales(points, mode, width, height);
  const chart = svg('svg', {
    viewBox: `0 0 ${width} ${height}`, role: 'group',
    'aria-label': `Intelligence composite versus ${mode === 'cost' ? 'API price' : 'output speed'}`,
  });

  for (const tick of layout.yTicks) {
    const y = layout.y(tick);
    chart.append(svg('line', { x1: layout.left, x2: layout.right, y1: y, y2: y, class: 'frontier-gridline' }),
      svg('text', { x: layout.left - 10, y: y + 4, 'text-anchor': 'end' }, String(tick)));
  }
  for (const tick of layout.xTicks) {
    const x = layout.x(tick);
    chart.append(svg('line', { x1: x, x2: x, y1: layout.top, y2: layout.bottom, class: 'frontier-gridline' }),
      svg('text', { x, y: layout.bottom + 22, 'text-anchor': 'middle' }, mode === 'cost' ? usd(tick) : String(tick)));
  }
  chart.append(
    svg('text', { x: width < 280 ? width / 2 : (layout.right + layout.left) / 2, y: height - 5, 'text-anchor': 'middle' },
      mode === 'cost' ? 'USD per 1M tokens · log scale' : 'Output tokens per second'),
    svg('polyline', { points: leaders.map(({ x, y }) => `${layout.x(x)},${layout.y(y)}`).join(' '), class: 'frontier-line' }),
  );

  // Spread coincident points vertically by a few pixels; the marker targets still
  // show the exact shared values. Leader markers also have buttons in the rail.
  const samePosition = new Map<string, number>();
  for (const point of points) {
    const key = `${point.x}|${point.y}`;
    const index = samePosition.get(key) ?? 0;
    samePosition.set(key, index + 1);
    const offset = Math.ceil(index / 2) * (index % 2 ? 10 : -10);
    const leader = leaders.includes(point);
    const marker = svg('g', {
      role: 'button', tabindex: 0, class: 'frontier-marker',
      transform: `translate(${layout.x(point.x)} ${layout.y(point.y) + offset})`,
      'aria-label': `${point.model.name}, ${point.y.toFixed(1)} out of 100, ${mLabel(mode, point.x)}${leader ? ', Pareto leader' : ''}`,
    });
    marker.append(
      svg('circle', { r: 17, fill: 'transparent', class: 'frontier-hit' }),
      svg('circle', { r: leader ? 8 : 6, fill: point.model.colour, class: 'frontier-dot' }),
      svg('title', {}, `${point.model.name} · ${mLabel(mode, point.x)}`),
    );
    marker.addEventListener('focus', () => inspectPoint(point));
    marker.addEventListener('click', () => inspectPoint(point));
    marker.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') inspectPoint(point);
    });
    marker.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        inspectPoint(point);
      }
    });
    chart.append(marker);
  }
  plot.replaceChildren(chart);
}

function renderMatrix() {
  const usage = workload();
  const filter = weights.value as WeightFilter;
  points = usage || mode === 'speed' ? getPoints(models, mode, usage ?? { input: 0, output: 0 }, filter) : [];
  const leaders = getLeaders(points, mode);
  summary.textContent = `${points.length} ${points.length === 1 ? 'model' : 'models'} plotted · ${leaders.length} on the frontier`;
  empty.hidden = points.length > 0;
  if (!points.length) {
    empty.textContent = mode === 'cost' && (!usage || usage.input + usage.output === 0)
      ? 'Enter a workload above zero in the comparison below to plot API prices.'
      : mode === 'speed' && !models.some((model) => model.speed && model.composite !== null)
        ? 'No evaluated models have a recent output speed measurement we can republish.'
        : 'No models match this view. Try all model weights or switch axes.';
  }
  rail.replaceChildren(...leaders.map((point) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.append(labelled('strong', point.model.name), labelled('span', mLabel(mode, point.x)));
    button.addEventListener('click', () => inspectPoint(point));
    item.append(button);
    return item;
  }));
  const providers = new Map(points.map((point) => [point.model.provider, point.model.colour]));
  legend.replaceChildren(...[...providers].sort(([a], [b]) => a.localeCompare(b)).map(([name, colour]) => {
    const item = labelled('li', name);
    const dot = labelled('span', '');
    dot.style.backgroundColor = colour;
    item.prepend(dot);
    return item;
  }));
  const active = points.find((point) => point.model.id === focused?.id) ?? leaders[0];
  if (active) inspectPoint(active);
  else {
    focused = undefined;
    inspect.replaceChildren();
    updatePickerOptions();
  }
  download.disabled = !points.length || downloading;
  drawPlot(leaders);
}

function renderComparison() {
  const usage = workload();
  workloadFeedback.hidden = Boolean(usage);
  workloadFeedback.textContent = 'The workload could not be calculated. Enter both token volumes as numbers between 0 and 1 billion.';
  const chosen = pickIds().flatMap((id) => byModel.get(id) ?? []);
  const baseline = byModel.get(picks[0].value);
  updatePickerOptions();
  if (!baseline || chosen.length < 2) {
    results.replaceChildren(labelled('p', 'Choose a baseline and a second model to see the comparison.'));
    return;
  }

  const cards = chosen.map((model) => {
    const card = document.createElement('article');
    const annual = usage && model.price ? 12 * monthlyCost(model.price, usage) : null;
    const baselineCost = usage && baseline.price ? 12 * monthlyCost(baseline.price, usage) : null;
    const saving = annual !== null && baselineCost !== null ? baselineCost - annual : null;
    card.append(labelled('h3', model.name),
      labelled('p', `${model.provider} · ${model.open ? 'Open-weight' : 'Proprietary'}`),
      labelled('p', model.composite === null ? score(model) : `${score(model)} / 100 intelligence composite`),
      labelled('strong', annual === null ? 'Annual cost unavailable' : `${usd(annual)} / year`));
    if (model.id !== baseline.id && saving !== null) {
      card.append(labelled('p', Math.abs(saving) < 0.005 ? 'Same annual cost as baseline'
        : `${usd(Math.abs(saving))} ${saving > 0 ? 'less' : 'more'} per year vs baseline`));
    } else if (model.id === baseline.id) card.append(labelled('p', 'Comparison baseline'));

    if (model.price) {
      card.append(labelled('small', `${usd(model.price.input)} in / ${usd(model.price.output)} out per 1M tokens`));
      card.append(link(`Provider rate · ${formatDate(model.price.date)}`, model.price.url));
      if (model.price.variant) card.append(labelled('small', model.price.variant));
    }
    const speed = model.speed;
    const baseSpeed = baseline.speed;
    if (speed) {
      card.append(labelled('p', `${speed.value} tok/s · ${speed.ttftMs} ms to first text · ${formatDate(speed.date)}`));
      if (model.id !== baseline.id && baseSpeed) {
        card.append(labelled('small', baseSpeed.source === speed.source && baseSpeed.endpoint === speed.endpoint
          ? `${(speed.value / baseSpeed.value).toFixed(2)}× baseline output speed` : 'Speed ratio unavailable across measurement sources or endpoints'));
      }
    } else card.append(labelled('small', 'No recent permitted speed measurement'));
    return card;
  });
  const grid = document.createElement('div');
  grid.className = 'frontier-model-grid';
  grid.append(...cards);
  results.replaceChildren(grid, benchmarkTable(chosen, baseline));
}

function benchmarkTable(models: FrontierModel[], baseline: FrontierModel) {
  const details = document.createElement('details');
  details.className = 'frontier-benchmarks';
  details.open = true;
  const title = document.createElement('summary');
  title.textContent = 'Benchmark scores and deltas';
  details.append(title);
  const rows = definitions.filter(({ id }) => models.some((model) => model.scores[id]));
  if (!rows.length) {
    details.append(labelled('p', 'No source-backed benchmark results for these models.'));
    return details;
  }
  const scroller = document.createElement('div');
  scroller.className = 'frontier-table-scroll';
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', 'Benchmark scores table');
  scroller.tabIndex = 0;
  const table = document.createElement('table');
  const caption = table.createCaption();
  caption.textContent = 'Swipe or scroll to see all model scores.';
  caption.className = 'frontier-table-caption';
  const heading = table.createTHead().insertRow();
  for (const label of ['Benchmark', ...models.map((model) => model.name)]) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = label;
    heading.append(cell);
  }
  const body = table.createTBody();
  for (const definition of rows) {
    const row = body.insertRow();
    const titleCell = document.createElement('th');
    titleCell.scope = 'row';
    titleCell.textContent = definition.name;
    titleCell.append(labelled('small', definition.higher ? 'Higher is better' : 'Lower is better'));
    row.append(titleCell);
    for (const model of models) {
      const cell = row.insertCell();
      const result = model.scores[definition.id];
      const reference = baseline.scores[definition.id];
      if (!result) {
        cell.textContent = 'No sourced result';
        continue;
      }
      cell.append(link(String(result.value), result.url), labelled('small', formatDate(result.date)));
      if (model.id !== baseline.id && reference) {
        const delta = Number((result.value - reference.value).toPrecision(12));
        cell.append(labelled('small', `${delta > 0 ? '+' : ''}${delta} vs baseline`));
      } else if (model.id !== baseline.id) cell.append(labelled('small', 'No baseline result'));
    }
  }
  scroller.append(table);
  details.append(scroller);
  return details;
}

async function downloadCard() {
  if (downloading || !points.length) return;
  const usage = workload();
  if (mode === 'cost' && !usage) return;
  const label = weights.selectedOptions[0].text;
  const mix = usage ? Math.round(100 * usage.input / (usage.input + usage.output)) : 0;
  const markup = frontierCard(points, mode, snapshot, label, `${mix}% input / ${100 - mix}% output`);
  downloading = true;
  download.disabled = true;
  downloadStatus.hidden = false;
  downloadStatus.textContent = 'Preparing PNG…';
  try {
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = CARD_WIDTH;
    canvas.height = CARD_HEIGHT;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(image, 0, 0);
    const anchor = document.createElement('a');
    anchor.href = canvas.toDataURL('image/png');
    anchor.download = `airh-frontier-${mode}-${snapshot}.png`;
    anchor.click();
    downloadStatus.textContent = 'PNG ready.';
  } catch {
    downloadStatus.textContent = 'The PNG could not be generated. Try downloading it again.';
  } finally {
    downloading = false;
    download.disabled = !points.length;
  }
}

for (const radio of modes) radio.addEventListener('change', () => {
  mode = radio.value as FrontierMode;
  downloadStatus.hidden = true;
  renderMatrix();
});
weights.addEventListener('change', renderMatrix);
for (const select of picks) select.addEventListener('change', renderComparison);
for (const field of [input, output]) field.addEventListener('input', () => {
  renderMatrix();
  renderComparison();
});
add.addEventListener('click', () => {
  if (!focused) return;
  const slot = picks.find((pick) => !pick.value) ?? picks[2];
  slot.value = focused.id;
  renderComparison();
  slot.focus();
});
download.addEventListener('click', downloadCard);

picks.forEach((pick, index) => { pick.value = defaultIds[index] ?? ''; });
renderMatrix();
renderComparison();
new ResizeObserver(() => requestAnimationFrame(() => drawPlot(getLeaders(points, mode)))).observe(plot);
