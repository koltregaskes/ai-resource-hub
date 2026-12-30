import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importStoredNewsExport, storedExportBasicAuthHeader, STORED_EXPORT_BRANCH, STORED_EXPORT_PATH, STORED_EXPORT_REPO } from './import-stored-news-export.mjs';

const workflow = readFileSync(new URL('../.github/workflows/scrape.yml', import.meta.url), 'utf8');

test('hourly scrape imports the private stored export and does not fetch publisher feeds', () => {
  assert.match(workflow, /WEBSITE_TOOLS_READ_TOKEN/);
  assert.match(workflow, /scripts\/import-stored-news-export\.mjs/);
  assert.doesNotMatch(workflow, /refresh-routed-feed\.mjs/);
  assert.doesNotMatch(workflow, /raw\.githubusercontent\.com/);
  assert.equal(STORED_EXPORT_REPO, 'https://github.com/koltregaskes/website-tools.git');
  assert.equal(STORED_EXPORT_BRANCH, 'news-feed');
  assert.equal(STORED_EXPORT_PATH, 'pipelines/news/output/ai-resource-hub/news-feed-latest.json');
});

test('private clone uses URL-scoped GitHub Basic authentication', () => {
  const source = readFileSync(new URL('./import-stored-news-export.mjs', import.meta.url), 'utf8');
  assert.match(source, /http\.https:\/\/github\.com\/\.extraHeader=/);
  assert.match(source, /x-access-token:/);
  assert.doesNotMatch(source, /AUTHORIZATION: bearer/i);
  const header = storedExportBasicAuthHeader('fixture-token');
  assert.match(header, /^AUTHORIZATION: basic /);
  assert.equal(
    Buffer.from(header.slice('AUTHORIZATION: basic '.length), 'base64').toString('utf8'),
    'x-access-token:fixture-token',
  );
});

test('stored export import writes central provenance from the gatherer file', () => {
  const directory = mkdtempSync(join(tmpdir(), 'airh-stored-news-'));
  try {
    const sourceFile = join(directory, 'news-feed-latest.json');
    const outputFile = join(directory, 'imported.json');
    const generated = '2026-12-30T12:00:00.000Z';
    writeFileSync(sourceFile, JSON.stringify({
      site: 'AI Resource Hub',
      generated,
      article_count: 1,
      articles: [{
        title: 'Anthropic launches a coding agent',
        url: 'https://example.com/agent',
        source: 'Anthropic News',
        summary: 'The lab released an AI coding agent.',
        category: 'ai_tools',
        date: '2026-12-30T11:00:00.000Z',
      }],
    }));
    const feed = importStoredNewsExport({
      sourceFile,
      outputFile,
      now: new Date('2026-12-30T12:30:00.000Z'),
    });
    assert.equal(feed.provenance, 'central-routed-export');
    assert.equal(feed.article_count, 1);
    assert.equal(JSON.parse(readFileSync(outputFile, 'utf8')).articles[0].url, 'https://example.com/agent');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
