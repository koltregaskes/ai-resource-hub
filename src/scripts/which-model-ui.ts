import { formatDate } from '../lib/frontier';
import { whichModelCard } from '../lib/which-model-card';
import { downloadCardPng } from './download-card-png';

const router = document.getElementById('which-model')!;
const taskChoices = [...router.querySelectorAll<HTMLInputElement>('input[name="router-task"]')];
const filterSet = router.querySelector<HTMLFieldSetElement>('.router-filters')!;
const filterChoices = [...router.querySelectorAll<HTMLInputElement>('input[name="router-filter"]')];
const choices = [...taskChoices, ...filterChoices];
const heading = document.getElementById('router-results-title')!;
const description = document.getElementById('router-description')!;
const coverage = document.getElementById('router-coverage')!;
const results = document.getElementById('router-results')!;
const download = router.querySelector<HTMLButtonElement>('#router-export')!;
const status = document.getElementById('router-export-status')!;
const filterNote = document.getElementById('router-filter-note')!;
let exporting = false;

for (const row of router.querySelectorAll<HTMLElement>('[data-router-source]')) {
  const age = Date.now() - Date.parse(row.dataset.lastLive ?? '');
  if (!(age <= 48 * 3_600_000)) row.hidden = false;
}

function selectedPanel() {
  const task = taskChoices.find((choice) => choice.checked)!.value;
  const filter = filterChoices.find((choice) => choice.checked)!.value;
  const template = router.querySelector<HTMLTemplateElement>(`#router-${task}-${filter}`)!;
  return { task, filter, template, rows: JSON.parse(template.dataset.card!) as Parameters<typeof whichModelCard>[2] };
}

function render(updateUrl: boolean) {
  const { task, filter, template, rows } = selectedPanel();
  heading.textContent = template.dataset.task!;
  description.textContent = template.dataset.description!;
  coverage.textContent = template.dataset.coverage!;
  results.replaceChildren(template.content.cloneNode(true));
  status.textContent = '';
  download.disabled = exporting || rows.length === 0;
  download.hidden = rows.length === 0;
  const empty = template.dataset.empty !== undefined;
  filterSet.disabled = empty;
  for (const choice of filterChoices) choice.disabled = empty;
  filterNote.hidden = !empty;
  if (updateUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set('task', task);
    url.searchParams.set('filter', filter);
    window.history.replaceState(window.history.state, '', url);
  }
}

const params = new URLSearchParams(window.location.search);
(taskChoices.find((choice) => choice.value === params.get('task')) ?? taskChoices[0]).checked = true;
(filterChoices.find((choice) => choice.value === params.get('filter')) ?? filterChoices[0]).checked = true;
for (const choice of choices) {
  choice.disabled = false;
  choice.addEventListener('change', () => render(true));
}
render(false);

// The empty states offer a way on: another task, or the same task unfiltered.
results.addEventListener('click', (event) => {
  const jump = (event.target as Element).closest<HTMLButtonElement>('.router-jump');
  if (!jump) return;
  const { routerTask, routerFilter } = jump.dataset;
  const choice = routerTask
    ? taskChoices.find(({ value }) => value === routerTask)!
    : filterChoices.find(({ value }) => value === routerFilter)!;
  choice.checked = true;
  render(true);
  choice.focus();
});

download.addEventListener('click', async () => {
  const { task, filter, template, rows } = selectedPanel();
  const latest = router.dataset.latest!;
  if (exporting || !rows.length) return;
  exporting = true;
  download.disabled = true;
  status.textContent = 'Preparing PNG…';
  try {
    const markup = whichModelCard(template.dataset.task!, 'One leader per test. Scores from different tests do not compare.',
      rows, `Verified models only · Latest result ${formatDate(latest)} · Sources on the page`);
    await downloadCardPng(markup, `airh-which-model-${task}-${filter}.png`);
    status.textContent = 'PNG ready.';
  } catch {
    status.textContent = 'The share card could not be exported. Try the export button again.';
  } finally {
    exporting = false;
    download.disabled = selectedPanel().rows.length === 0;
  }
});
