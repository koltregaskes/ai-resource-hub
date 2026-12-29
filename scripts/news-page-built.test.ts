import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { shouldDisplayItem } from '../src/components/NewsFilter';
import { loadNewsItems } from '../src/data/news-digests';

// Exercise the production predicate, not a second copy of the exclusion rules.
// Run after npm run build.

test('news header counts only stories eligible for the list', () => {
  const news = loadNewsItems();
  const visibleNews = news.filter((item) => shouldDisplayItem(item));
  const excludedTitles = news.filter((item) => !shouldDisplayItem(item)).map((item) => item.title);
  const html = readFileSync('dist/news/index.html', 'utf8').replaceAll('<!-- -->', '');

  assert.ok(
    html.includes(`Showing ${visibleNews.length} of ${visibleNews.length} articles`),
    'The built list should show every eligible story',
  );

  if (visibleNews.length === 0) {
    assert.ok(html.includes('Browse past coverage in the edition archive.'));
    return;
  }

  const latest = visibleNews[0];
  const sourceCount = new Set(visibleNews.map((item) => item.source)).size;
  const expectedHeader = `${visibleNews.length} articles · ${sourceCount} sources · Latest story <time datetime="${latest.date}">${latest.dateLabel}</time>`;
  assert.ok(
    html.includes(expectedHeader),
    `Expected built header: ${expectedHeader}\nExcluded by the shared rule: ${excludedTitles.join(' | ') || 'none'}`,
  );
});
