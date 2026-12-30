import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROUTED_FEED_FILE } from '../src/data/routed-news-input.mjs';
import { prepareRoutedFeed } from './import-routed-feed.mjs';

export const STORED_EXPORT_REPO = 'https://github.com/koltregaskes/website-tools.git';
export const STORED_EXPORT_BRANCH = 'news-feed';
export const STORED_EXPORT_PATH = 'pipelines/news/output/ai-resource-hub/news-feed-latest.json';

export function storedExportBasicAuthHeader(token) {
  if (!token) throw new Error('WEBSITE_TOOLS_READ_TOKEN is required to read the private stored news export.');
  return `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64')}`;
}

function redact(text, token) {
  let value = String(text || '');
  if (!token) return value;
  const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
  return value.split(token).join('***').split(basic).join('***');
}

export function cloneStoredNewsExport({ token, dest }) {
  const result = spawnSync('git', [
    '-c', `http.https://github.com/.extraHeader=${storedExportBasicAuthHeader(token)}`,
    'clone', '--depth', '1', '--branch', STORED_EXPORT_BRANCH, '--single-branch',
    STORED_EXPORT_REPO, dest,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.status !== 0) {
    throw new Error(redact(result.stderr || result.stdout || 'Could not clone the private stored news export.', token).trim());
  }
  return join(dest, STORED_EXPORT_PATH);
}

export function importStoredNewsExport({ sourceFile, outputFile = resolve(ROUTED_FEED_FILE), now = new Date() } = {}) {
  if (!sourceFile || !existsSync(sourceFile)) {
    throw new Error(`Stored news export not found at ${sourceFile || STORED_EXPORT_PATH}.`);
  }
  let previous;
  try {
    previous = JSON.parse(readFileSync(outputFile, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const feed = prepareRoutedFeed(JSON.parse(readFileSync(sourceFile, 'utf8')), previous, now);
  const temp = `${outputFile}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(feed, null, 2)}\n`);
    renameSync(temp, outputFile);
  } finally {
    rmSync(temp, { force: true });
  }
  return feed;
}

function warnAndKeep(message) {
  console.warn(`import-stored-news-export: ${message}; keeping the existing feed.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const localFile = process.argv[2];
  let checkoutDir;
  try {
    let sourceFile = localFile;
    if (!sourceFile) {
      const token = process.env.WEBSITE_TOOLS_READ_TOKEN || '';
      if (!token) {
        warnAndKeep('WEBSITE_TOOLS_READ_TOKEN is not available');
        process.exit(0);
      }
      checkoutDir = mkdtempSync(join(tmpdir(), 'airh-news-export-'));
      sourceFile = cloneStoredNewsExport({ token, dest: checkoutDir });
    }
    const feed = importStoredNewsExport({ sourceFile });
    console.log(`Imported ${feed.article_count} stored AI stories from ${feed.generated}.`);
  } catch (error) {
    warnAndKeep(error?.message || error);
  } finally {
    if (checkoutDir) rmSync(checkoutDir, { recursive: true, force: true });
  }
}
