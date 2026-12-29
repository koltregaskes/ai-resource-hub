import { useMemo, useState } from 'react';
import type { ArenaSnapshot } from '../data/arena-categories';
import type { Category, CategoryResult } from '../data/category-ranks';
import { sourceHasStopped } from '../data/benchmark-freshness';

interface Props {
  epoch: Category[];
  /** Address of the Arena file, or null when we have none. */
  arenaUrl: string | null;
  /** Development only: a clearly labelled made-up sample. */
  arenaSample?: ArenaSnapshot | null;
  modelsBase: string;
}

type Source = 'epoch' | 'arena';
type ArenaState = { status: 'idle' | 'loading' | 'failed' } | { status: 'ready'; snapshot: ArenaSnapshot };

const MODELS_PER_PAGE = 12;
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const control = 'mt-1 block w-full min-w-0 rounded-lg border border-(--color-border) bg-(--color-bg-tertiary) px-3 py-2.5 text-sm text-(--color-text-primary)';
const card = 'min-w-0 rounded-xl border border-(--color-border) bg-(--color-bg-card) p-4';
const button = 'min-h-8 rounded border border-(--color-border) px-3 text-sm text-(--color-text-primary)';

export default function CategoryRanks({ epoch, arenaUrl, arenaSample = null, modelsBase }: Props) {
  const [source, setSource] = useState<Source>('epoch');
  const [arena, setArena] = useState<ArenaState>(arenaSample ? { status: 'ready', snapshot: arenaSample } : { status: 'idle' });
  const [categoryId, setCategoryId] = useState('all');
  const [show, setShow] = useState<'rank' | 'score'>('rank');
  const [picked, setPicked] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(MODELS_PER_PAGE);

  const snapshot = arena.status === 'ready' ? arena.snapshot : null;
  const categories = source === 'epoch' ? epoch : snapshot?.categories ?? [];
  const category = categories.find((entry) => entry.id === categoryId) ?? null;

  // Arena splits some boards into many smaller ones. The cards show whole boards; the menu has them all.
  const wholeBoards = categories.filter(({ id }) => id.endsWith(':overall'));
  const cardCategories = source === 'arena' && wholeBoards.length ? wholeBoards : categories;

  const models = useMemo(() => {
    const found = new Map<string, Map<string, CategoryResult>>();
    for (const entry of categories) {
      for (const result of entry.results) {
        if (!found.has(result.model)) found.set(result.model, new Map());
        found.get(result.model)!.set(entry.id, result);
      }
    }
    return [...found].map(([name, results]) => ({
      name,
      results,
      covered: cardCategories.filter(({ id }) => results.has(id)).length,
      newest: [...results.values()].map(({ date }) => date).sort().at(-1)!,
    })).sort((a, b) => b.covered - a.covered || b.newest.localeCompare(a.newest) || a.name.localeCompare(b.name));
  }, [categories]);

  const kept = models.filter(({ name }) => !picked.length || picked.includes(name));
  // Ranks come with the data. Filtering only hides rows, so ranks 1 and 3 stay 1 and 3.
  const inCategory = category
    ? kept.filter(({ results }) => results.has(category.id))
        .sort((a, b) => a.results.get(category.id)!.rank - b.results.get(category.id)!.rank || a.name.localeCompare(b.name))
    : kept;
  const without = kept.length - inCategory.length;
  const visible = inCategory.slice(0, limit);

  async function changeSource(next: Source) {
    setSource(next);
    setCategoryId('all');
    setPicked([]);
    setSearch('');
    setLimit(MODELS_PER_PAGE);
    if (next !== 'arena' || !arenaUrl || arena.status === 'ready') return;
    setArena({ status: 'loading' });
    try {
      const response = await fetch(arenaUrl);
      if (!response.ok) throw new Error(String(response.status));
      setArena({ status: 'ready', snapshot: await response.json() });
    } catch {
      setArena({ status: 'failed' });
    }
  }

  const value = (entry: Category, result: CategoryResult) => {
    if (show === 'score') return source === 'epoch' ? `${result.score.toFixed(1)} out of 100` : `Rating ${result.score.toFixed(0)}`;
    return source === 'epoch' ? `${result.rank} of ${entry.results.length}` : `Arena rank ${result.rank}`;
  };

  const evidence = (entry: Category, result: CategoryResult) => (
    <span className="block text-xs text-(--color-text-secondary)">
      {show === 'score' && result.detail && <span className="block">{result.detail}</span>}
      <a href={result.sourceUrl} className="inline-flex min-h-6 items-center underline" aria-label={`Source for ${result.model}, ${entry.label}`}>
        {snapshot?.synthetic && source === 'arena' ? 'Made-up sample' : source === 'epoch' ? 'Epoch AI' : 'Arena'}
      </a>
      , <time dateTime={result.date}>{dateFormat.format(new Date(result.date))}</time>
    </span>
  );

  const position = (entry: Category, result: CategoryResult) => {
    const last = Math.max(...entry.results.map(({ rank }) => rank));
    return (
      <span aria-hidden="true" className="relative mt-1 block h-1.5 rounded-full bg-(--color-bg-tertiary)">
        <span className="absolute top-0 h-1.5 w-3 -translate-x-1/2 rounded-full bg-(--color-accent)"
          style={{ left: `calc(0.375rem + (100% - 0.75rem) * ${last > 1 ? (result.rank - 1) / (last - 1) : 0})` }} />
      </span>
    );
  };

  const name = (model: string, results: Map<string, CategoryResult>) => {
    const id = [...results.values()][0]?.modelId;
    return id ? <a href={`${modelsBase}${id}/`} className="inline-flex min-h-6 items-center hover:text-(--color-accent)">{model}</a> : model;
  };

  const matches = models.filter((model) => model.name.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="min-w-0 text-xs text-(--color-text-secondary)">
          Source
          <select className={control} value={source} onChange={(event) => changeSource(event.target.value as Source)}>
            <option value="epoch">Epoch AI: test scores</option>
            <option value="arena">Arena: people’s votes</option>
          </select>
        </label>
        <label className="min-w-0 text-xs text-(--color-text-secondary)">
          Category
          <select className={control} value={category ? category.id : 'all'} disabled={!categories.length}
            onChange={(event) => { setCategoryId(event.target.value); setLimit(MODELS_PER_PAGE); }}>
            <option value="all">All categories</option>
            {categories.map((entry) => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
          </select>
        </label>
        <label className="min-w-0 text-xs text-(--color-text-secondary)">
          Show
          <select className={control} value={show} onChange={(event) => setShow(event.target.value as 'rank' | 'score')}>
            <option value="rank">Rank</option>
            <option value="score">{source === 'epoch' ? 'Score' : 'Arena rating'}</option>
          </select>
        </label>
      </div>

      {models.length > 0 && (
        <details className="mt-3 rounded-lg border border-(--color-border) bg-(--color-bg-card) p-3">
          <summary className="min-h-6 cursor-pointer text-sm text-(--color-text-primary)">
            Choose models ({picked.length ? `${picked.length} chosen` : 'all shown'})
          </summary>
          <label className="mt-2 block text-xs text-(--color-text-secondary)">
            Find a model
            <input type="search" className={control} value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <fieldset className="mt-2">
            <legend className="sr-only">Models to show</legend>
            <div className="grid max-h-60 gap-x-4 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {matches.map((model) => (
                <label key={model.name} className="flex min-h-8 min-w-0 items-center gap-2 text-sm text-(--color-text-primary)">
                  <input type="checkbox" className="size-4 shrink-0" checked={picked.includes(model.name)}
                    onChange={(event) => setPicked(event.target.checked ? [...picked, model.name] : picked.filter((item) => item !== model.name))} />
                  <span className="min-w-0 wrap-anywhere">{model.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {!matches.length && <p className="text-sm text-(--color-text-secondary)">No model matches.</p>}
          {picked.length > 0 && <button type="button" className={`${button} mt-2`} onClick={() => setPicked([])}>Show all models</button>}
        </details>
      )}

      {source === 'arena' && snapshot && (
        <div className="mt-3 text-xs leading-relaxed text-(--color-text-secondary)">
          {snapshot.synthetic && (
            <p role="alert" className="mb-2 text-sm font-semibold text-(--color-danger)">Made-up sample data. These models and numbers are not real.</p>
          )}
          <p>
            Data: <a href={snapshot.datasetUrl} className="underline">{snapshot.credit}</a>
            {!snapshot.synthetic && <>, licensed <a href={snapshot.licenceUrl} className="underline">CC BY 4.0</a></>}. {snapshot.changes}{' '}
            Read on <time dateTime={snapshot.retrievedAt}>{dateFormat.format(new Date(snapshot.retrievedAt))}</time>.
            {!snapshot.synthetic && sourceHasStopped(snapshot.retrievedAt, new Date(), 72) && (
              <strong className="text-(--color-warning)"> Updates have stopped, so check each date.</strong>
            )}
          </p>
        </div>
      )}

      <p className="mt-4 mb-3 text-sm text-(--color-text-secondary)" role="status">
        {source === 'arena' && !snapshot
          ? arena.status === 'loading' ? 'Loading Arena ranks…'
            : arena.status === 'failed' ? 'Arena ranks didn’t load. Every Arena category is unknown for now.'
              : 'We don’t have Arena ranks yet. Every Arena category is unknown.'
          : <>
              Showing {visible.length} of {inCategory.length} model{inCategory.length === 1 ? '' : 's'}
              {category ? ` in ${category.label} (${category.test}).` : ', those with the most categories first.'}
              {category && without > 0 && ` ${without} other${without === 1 ? ' has' : 's have'} no result here, so ${without === 1 ? 'its rank is' : 'their ranks are'} unknown.`}
            </>}
      </p>

      {category ? (
        <ul className="space-y-2" data-category-list={category.id}>
          {visible.map(({ name: model, results }) => {
            const result = results.get(category.id)!;
            return (
              <li key={model} className={`${card} grid gap-x-4 gap-y-1 sm:grid-cols-[1fr_1fr]`} data-rank={result.rank}>
                <div className="min-w-0 font-semibold wrap-anywhere text-(--color-text-primary)">{name(model, results)}</div>
                <div className="min-w-0">
                  <strong className="tabular-nums text-(--color-text-primary)">{value(category, result)}</strong>
                  {show === 'rank' && position(category, result)}
                  {evidence(category, result)}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {visible.map(({ name: model, results }) => (
            <article key={model} className={card}>
              <h2 className="text-base font-semibold wrap-anywhere text-(--color-text-primary)">{name(model, results)}</h2>
              <dl className="mt-2 space-y-2">
                {cardCategories.map((entry) => {
                  const result = results.get(entry.id);
                  return (
                    <div key={entry.id} className="border-t border-(--color-border) pt-2">
                      <dt className="text-xs text-(--color-text-secondary)">{entry.label}</dt>
                      <dd className="text-sm text-(--color-text-primary)">
                        {result ? <><strong className="tabular-nums">{value(entry, result)}</strong>{show === 'rank' && position(entry, result)}{evidence(entry, result)}</> : 'Unknown'}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </article>
          ))}
        </div>
      )}

      {visible.length < inCategory.length && (
        <button type="button" className={`${button} mt-4`} onClick={() => setLimit(limit + MODELS_PER_PAGE)}>Show more models</button>
      )}
    </div>
  );
}
