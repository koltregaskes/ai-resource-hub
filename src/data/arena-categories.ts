import type { Category } from './category-ranks';

/**
 * Arena's openly licensed leaderboard dataset. We read it from Hugging Face only,
 * never from the Arena website, whose terms bar extraction.
 */
export const ARENA_DATASET = 'lmarena-ai/leaderboard-dataset';
export const ARENA_DATASET_URL = `https://huggingface.co/datasets/${ARENA_DATASET}`;
export const ARENA_LICENCE = 'cc-by-4.0';
export const ARENA_LICENCE_URL = 'https://creativecommons.org/licenses/by/4.0/';
export const ARENA_TERMS_URL = 'https://arena.ai/terms-of-use';

/** One set of ratings. Ranks from different boards are never combined. */
export const ARENA_BOARDS = [
  ['text', 'Text'],
  ['vision', 'Vision'],
  ['webdev', 'Web development'],
  ['search', 'Search'],
  ['document', 'Documents'],
] as const;

export interface ArenaSnapshot {
  synthetic?: boolean;
  dataset: string;
  datasetUrl: string;
  licence: string;
  licenceUrl: string;
  credit: string;
  changes: string;
  retrievedAt: string;
  categories: Category[];
}

/** Hugging Face column names. A missing column stops the collector instead of guessing. */
export const ARENA_COLUMNS = ['model_name', 'rank', 'rating', 'category', 'leaderboard_publish_date'] as const;

const title = (value: string) => value.replace(/[_-]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase());

/** Keeps Arena's own rank. A row we can't read fails the whole board, so a gap never shifts anyone's place. */
export function parseArenaBoard(board: string, boardLabel: string, rows: Record<string, unknown>[]): Category[] {
  if (!rows.length) throw new Error(`Arena ${board}: no rows`);
  const missing = ARENA_COLUMNS.filter((column) => !(column in rows[0]));
  if (missing.length) throw new Error(`Arena ${board}: missing columns ${missing.join(', ')}`);
  const newest = rows.map((row) => String(row.leaderboard_publish_date).slice(0, 10)).sort().at(-1)!;
  const categories = new Map<string, Category>();
  for (const row of rows) {
    const date = String(row.leaderboard_publish_date).slice(0, 10);
    const { model_name: model, rank, rating, category } = row;
    if (typeof model !== 'string' || !model.trim() || typeof category !== 'string' || !category.trim() ||
        !Number.isInteger(rank) || (rank as number) < 1 || typeof rating !== 'number' || !Number.isFinite(rating) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) {
      throw new Error(`Arena ${board}: unreadable row for ${String(model)}`);
    }
    // One publication date per board: ranks from two dates don't belong in one list.
    if (date !== newest) continue;
    const id = `${board}:${category}`;
    const label = category === 'overall' ? boardLabel : `${boardLabel}: ${title(category)}`;
    const entry = categories.get(id) ?? { id, label, test: `Arena ${boardLabel} board`, results: [] };
    if (entry.results.some((result) => result.model === model)) throw new Error(`Arena ${id}: ${model} is listed twice`);
    entry.results.push({ model, modelId: null, rank: rank as number, score: rating, sourceUrl: ARENA_DATASET_URL, date, detail: null });
    categories.set(id, entry);
  }
  for (const entry of categories.values()) entry.results.sort((a, b) => a.rank - b.rank || a.model.localeCompare(b.model));
  return [...categories.values()].sort((a, b) => Number(b.label === boardLabel) - Number(a.label === boardLabel) || a.label.localeCompare(b.label));
}

/** Refuses anything that isn't the licensed dataset. Made-up samples load only when `allowSynthetic` is set. */
export function checkArenaSnapshot(snapshot: ArenaSnapshot, allowSynthetic = false): ArenaSnapshot {
  if (snapshot.synthetic && !allowSynthetic) throw new Error('Made-up Arena sample data must not be published');
  if (!snapshot.synthetic && (snapshot.dataset !== ARENA_DATASET || snapshot.datasetUrl !== ARENA_DATASET_URL ||
      snapshot.licence !== ARENA_LICENCE || snapshot.licenceUrl !== ARENA_LICENCE_URL ||
      !snapshot.credit || !snapshot.changes || !Number.isFinite(Date.parse(snapshot.retrievedAt)))) {
    throw new Error('Arena snapshot is missing its dataset, licence, credit or date');
  }
  return snapshot;
}
