import { useState, useMemo } from 'react';

interface Benchmark {
  id: string;
  name: string;
  category: string;
  description: string | null;
  scale_min: number;
  scale_max: number;
  higher_is_better: number | boolean;
  weight: number;
}

interface ModelEntry {
  id: string;
  name: string;
  provider: string;
  providerColour: string;
  scores: Record<string, number>;
  evidence: Record<string, { source: string | null; sourceUrl: string | null; measuredAt: string | null }>;
}

interface Props {
  benchmarks: Benchmark[];
  models: ModelEntry[];
}

type SortTarget = 'name' | 'provider' | string; // string = benchmark id

const scoreDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const MODELS_PER_PAGE = 12;

function formatScore(score: number, benchmarkId: string) {
  return score.toFixed(benchmarkId === 'chatbot-arena-elo' ? 0 : 1);
}

function getScoreColour(score: number, min: number, max: number): string {
  const ratio = (score - min) / (max - min);
  if (ratio >= 0.9) return 'var(--color-success)';
  if (ratio >= 0.75) return 'var(--color-accent)';
  if (ratio >= 0.6) return 'var(--color-warning)';
  return 'var(--color-text-secondary)';
}

export default function BenchmarkTable({ benchmarks, models }: Props) {
  const [sortBy, setSortBy] = useState<SortTarget>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [pageIndex, setPageIndex] = useState(0);

  const categories = useMemo(() => {
    return [...new Set(benchmarks.map((b) => b.category))].sort();
  }, [benchmarks]);

  const filteredBenchmarks = useMemo(() => {
    if (categoryFilter === 'all') return benchmarks;
    return benchmarks.filter((b) => b.category === categoryFilter);
  }, [benchmarks, categoryFilter]);

  const handleSort = (target: SortTarget) => {
    setPageIndex(0);
    if (sortBy === target) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(target);
      setSortDir(target === 'name' || target === 'provider' ? 'asc' : 'desc');
    }
  };

  const sortedModels = useMemo(() => {
    let result = [...models];

    if (search) {
      const q = search.toLowerCase();
      result = result.filter(
        (m) => m.name.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q)
      );
    }

    result.sort((a, b) => {
      let cmp: number;
      if (sortBy === 'name') {
        cmp = a.name.localeCompare(b.name);
      } else if (sortBy === 'provider') {
        cmp = a.provider.localeCompare(b.provider);
      } else {
        const aScore = a.scores[sortBy] ?? -1;
        const bScore = b.scores[sortBy] ?? -1;
        cmp = aScore - bScore;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });

    return result;
  }, [models, search, sortBy, sortDir]);

  const firstModel = pageIndex * MODELS_PER_PAGE;
  const visibleModels = sortedModels.slice(firstModel, firstModel + MODELS_PER_PAGE);

  // Find best score per benchmark for highlighting
  const bestScores = useMemo(() => {
    const bests: Record<string, number> = {};
    for (const b of filteredBenchmarks) {
      let best = -Infinity;
      for (const m of models) {
        if (m.scores[b.id] !== undefined && m.scores[b.id] > best) {
          best = m.scores[b.id];
        }
      }
      if (best > -Infinity) bests[b.id] = best;
    }
    return bests;
  }, [filteredBenchmarks, models]);

  return (
    <div>
      {/* Controls */}
      <div className="flex flex-col sm:flex-row gap-3 mb-6">
        <div className="relative flex-1">
          <svg
            className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-muted)]"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="search"
            aria-label="Search benchmark models"
            placeholder="Search models..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPageIndex(0);
            }}
            className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[var(--color-bg-tertiary)] border border-[var(--color-border)] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-muted)] focus:border-[var(--color-accent)] focus:outline-none text-sm"
          />
        </div>
        <select aria-label="Benchmark category"
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPageIndex(0);
          }}
          className="px-4 py-2.5 rounded-lg bg-[var(--color-bg-tertiary)] border border-[var(--color-border)] text-[var(--color-text-primary)] text-sm focus:border-[var(--color-accent)] focus:outline-none min-w-[160px]"
        >
          <option value="all">All Categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c.charAt(0).toUpperCase() + c.slice(1)}
            </option>
          ))}
        </select>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-(--color-text-secondary)">
        <p aria-live="polite">
          {sortedModels.length > MODELS_PER_PAGE && `${firstModel + 1}–${firstModel + visibleModels.length} of `}
          {sortedModels.length} model{sortedModels.length !== 1 ? 's' : ''} &middot;{' '}
          {filteredBenchmarks.length} benchmark{filteredBenchmarks.length !== 1 ? 's' : ''}
        </p>
        {sortedModels.length > MODELS_PER_PAGE && (
          <div className="flex gap-2" role="group" aria-label="Benchmark results pages">
            <button type="button" className="min-h-8 rounded border border-(--color-border) px-3 disabled:opacity-60"
              disabled={pageIndex === 0} onClick={() => setPageIndex(pageIndex - 1)}>
              Previous
            </button>
            <button type="button" className="min-h-8 rounded border border-(--color-border) px-3 disabled:opacity-60"
              disabled={firstModel + visibleModels.length === sortedModels.length} onClick={() => setPageIndex(pageIndex + 1)}>
              Next
            </button>
          </div>
        )}
      </div>

      <div className="space-y-2 min-[761px]:hidden">
        <p className="mb-3 text-xs text-(--color-text-secondary)">
          Each model’s top result is selected by its position on the benchmark’s scoring scale.
        </p>
        {visibleModels.map((model) => {
          const results = filteredBenchmarks.flatMap((benchmark) => {
            const score = model.scores[benchmark.id];
            const date = model.evidence[benchmark.id]?.measuredAt;
            const range = benchmark.scale_max - benchmark.scale_min;
            if (score === undefined || !date || range <= 0) return [];
            const position = (score - benchmark.scale_min) / range;
            return [{ benchmark, score, date, position: benchmark.higher_is_better ? position : 1 - position }];
          });
          results.sort((a, b) => b.position - a.position);
          const [top, ...otherResults] = results;
          return (
            <article key={model.id} className="airh-landing-card">
              <h2 className="font-display text-lg font-semibold text-(--color-text-primary)">{model.name}</h2>
              <p className="text-xs text-(--color-text-secondary)">{model.provider}</p>
              {top ? (
                <>
                  <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 border-t border-(--color-border) pt-2">
                    <div>
                      <p className="text-xs text-(--color-text-secondary)">Top result · {top.benchmark.name}</p>
                      <time className="text-xs text-(--color-text-secondary)" dateTime={top.date}>{scoreDate.format(new Date(top.date))}</time>
                    </div>
                    <strong className="text-lg tabular-nums text-(--color-text-primary)">{formatScore(top.score, top.benchmark.id)}</strong>
                  </div>
                  {otherResults.length > 0 && (
                    <details className="mt-2">
                      <summary className="min-h-6 cursor-pointer text-sm text-(--color-accent)">More results</summary>
                      <ul className="mt-1 space-y-1 text-xs text-(--color-text-secondary)">
                        {otherResults.map(({ benchmark, score, date }) => (
                          <li key={benchmark.id}>
                            {benchmark.name} · {formatScore(score, benchmark.id)} · <time dateTime={date}>{scoreDate.format(new Date(date))}</time>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              ) : <p className="mt-2 text-sm text-(--color-text-secondary)">No dated result in this category.</p>}
            </article>
          );
        })}
      </div>

      <div tabIndex={0} role="region" aria-label="Scrollable comparison table" data-airh-scroll-region="true" className="table-scroll-container hidden min-[761px]:block rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-card)]">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--color-border)]">
              <th
                className="px-4 py-3 text-left font-semibold text-[var(--color-text-secondary)] cursor-pointer select-none hover:text-[var(--color-text-primary)] transition-colors whitespace-nowrap sticky left-0 bg-[var(--color-bg-card)] z-10"
                onClick={() => handleSort('name')}
              >
                Model
                <SortArrow active={sortBy === 'name'} dir={sortDir} />
              </th>
              <th
                className="px-4 py-3 text-left font-semibold text-[var(--color-text-secondary)] cursor-pointer select-none hover:text-[var(--color-text-primary)] transition-colors whitespace-nowrap"
                onClick={() => handleSort('provider')}
              >
                Provider
                <SortArrow active={sortBy === 'provider'} dir={sortDir} />
              </th>
              {filteredBenchmarks.map((b) => (
                <th
                  key={b.id}
                  className="px-3 py-3 text-right font-semibold text-[var(--color-text-secondary)] cursor-pointer select-none hover:text-[var(--color-text-primary)] transition-colors whitespace-nowrap"
                  onClick={() => handleSort(b.id)}
                  title={b.description ?? b.name}
                >
                  <span className="text-xs">{b.name}</span>
                  <SortArrow active={sortBy === b.id} dir={sortDir} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleModels.map((model) => (
              <tr
                key={model.id}
                className="border-b border-[var(--color-border)] last:border-b-0 hover:bg-[var(--color-bg-hover)] transition-colors"
              >
                <td className="px-4 py-3 font-medium text-[var(--color-text-primary)] whitespace-nowrap sticky left-0 bg-[var(--color-bg-card)]">
                  {model.name}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1.5 text-xs">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: model.providerColour }}
                    />
                    {model.provider}
                  </span>
                </td>
                {filteredBenchmarks.map((b) => {
                  const score = model.scores[b.id];
                  const evidence = model.evidence[b.id];
                  const isBest = score !== undefined && score === bestScores[b.id];
                  return (
                    <td
                      key={b.id}
                      className="px-3 py-3 text-right font-mono whitespace-nowrap"
                    >
                      {score !== undefined ? (
                        <div>
                        <span
                          className={isBest ? 'font-bold' : ''}
                          style={{
                            color: getScoreColour(score, b.scale_min, b.scale_max),
                          }}
                        >
                          {formatScore(score, b.id)}
                          {isBest && <span className="ml-1 text-[0.6rem]" title="Best score">&#9733;</span>}
                        </span>
                        <div className="font-sans text-[10px] text-[var(--color-text-muted)]">
                          {evidence?.sourceUrl && <a href={evidence.sourceUrl} className="underline">{evidence.source ?? 'Source'}</a>}
                          {evidence?.measuredAt && <time className="block" dateTime={evidence.measuredAt}>{evidence.measuredAt.slice(0, 10)}</time>}
                        </div>
                        </div>
                      ) : (
                        <span className="text-[var(--color-text-muted)]">—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>

      </div>

      {sortedModels.length === 0 && (
        <p className="airh-landing-card text-center text-(--color-text-secondary)">No models match your search.</p>
      )}

      <div className="mt-4 hidden flex-wrap gap-4 text-xs text-(--color-text-muted) min-[761px]:flex">
        <span>&#9733; = best score in column</span>
        <span>— = not yet measured</span>
        <span>Scores from official reports, each linked to its source</span>
      </div>
    </div>
  );
}

function SortArrow({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  if (!active) return null;
  return (
    <span className="ml-1 text-[var(--color-accent)]">
      {dir === 'asc' ? '▲' : '▼'}
    </span>
  );
}
