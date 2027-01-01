#!/usr/bin/env npx tsx
/**
 * Arena category ranks, from the licensed Hugging Face dataset only.
 * Stops without writing if the licence or the columns have changed; the last good file stays.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ARENA_BOARDS, ARENA_DATASET, ARENA_DATASET_URL, ARENA_LICENCE, ARENA_LICENCE_URL, checkArenaSnapshot, parseArenaBoard,
  type ArenaSnapshot,
} from '../../src/data/arena-categories';
import type { Category } from '../../src/data/category-ranks';

export const ARENA_FILE = 'public/data/arena-categories.json';
const REFRESH_HOURS = 20;
const PAGE = 100;
const MAX_PAGES = 150;
const API = 'https://datasets-server.huggingface.co';

type GetJson = (url: string) => Promise<any>;

// The whole read shares one time limit, so it can't hold up the hourly refresh.
let deadline: AbortSignal | undefined;

async function getJson(url: string): Promise<any> {
  deadline ??= AbortSignal.timeout(90_000);
  const response = await fetch(url, {
    signal: AbortSignal.any([deadline, AbortSignal.timeout(15_000)]),
    headers: { 'User-Agent': 'The-AI-Resource-Hub-Bot/1.0 (https://theairesourcehub.com)' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
  return response.json();
}

export async function collectArena(get: GetJson, now: Date): Promise<ArenaSnapshot> {
  const info = await get(`https://huggingface.co/api/datasets/${ARENA_DATASET}`);
  const licence = info?.cardData?.license;
  if (licence !== ARENA_LICENCE || info?.gated) throw new Error(`Arena dataset licence is now ${JSON.stringify(licence)}; not reading it`);

  const { splits } = await get(`${API}/splits?dataset=${encodeURIComponent(ARENA_DATASET)}`);
  const categories: Category[] = [];
  for (const [board, label] of ARENA_BOARDS) {
    // A board that isn't published is left out, and the page says its categories are unknown.
    if (!splits?.some((split: { config: string; split: string }) => split.config === board && split.split === 'latest')) {
      console.log(`  arena ${board}: not in the dataset`);
      continue;
    }
    const rows: Record<string, unknown>[] = [];
    for (let page = 0, total = 1; rows.length < total; page++) {
      if (page === MAX_PAGES) throw new Error(`Arena ${board}: more than ${MAX_PAGES * PAGE} rows`);
      const body = await get(`${API}/rows?dataset=${encodeURIComponent(ARENA_DATASET)}&config=${board}&split=latest&offset=${rows.length}&length=${PAGE}`);
      if (!Number.isInteger(body?.num_rows_total) || !body.rows?.length) throw new Error(`Arena ${board}: incomplete download`);
      total = body.num_rows_total;
      rows.push(...body.rows.map((entry: { row: Record<string, unknown> }) => entry.row));
    }
    categories.push(...parseArenaBoard(board, label, rows));
  }
  if (!categories.length) throw new Error('Arena dataset has none of the boards we show');
  return checkArenaSnapshot({
    dataset: ARENA_DATASET,
    datasetUrl: ARENA_DATASET_URL,
    licence: ARENA_LICENCE,
    licenceUrl: ARENA_LICENCE_URL,
    credit: 'Arena, leaderboard-dataset on Hugging Face',
    changes: 'We kept the latest rank, rating and date for five boards and shortened the labels. Ranks and ratings are unchanged.',
    retrievedAt: now.toISOString(),
    categories,
  });
}

async function main() {
  const now = new Date();
  const previous = fs.existsSync(ARENA_FILE) ? JSON.parse(fs.readFileSync(ARENA_FILE, 'utf8')) as ArenaSnapshot : null;
  if (previous && now.getTime() - Date.parse(previous.retrievedAt) < REFRESH_HOURS * 3_600_000) {
    console.log(`  arena: read ${previous.retrievedAt}; next read is due after ${REFRESH_HOURS} hours`);
    return;
  }
  const snapshot = await collectArena(getJson, now);
  const temporary = `${ARENA_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(snapshot) + '\n');
  fs.renameSync(temporary, ARENA_FILE);
  console.log(`  arena: ${snapshot.categories.length} categories`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // The page shows the date of every rank, so one missed read must not stop the hourly refresh.
  main().catch((error) => {
    console.log(`::warning title=Arena ranks not updated::${error instanceof Error ? error.message : error}`);
  });
}
