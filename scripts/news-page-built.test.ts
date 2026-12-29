import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { newsDateCutoff, shouldDisplayItem } from '../src/components/NewsFilter';
import { loadNewsItems } from '../src/data/news-digests';

// Exercise the production predicate, not a second copy of the exclusion rules.
// Run after npm run build.

test('news header counts only stories eligible for the list', () => {
  const news = loadNewsItems();
  const visibleNews = news.filter((item) => shouldDisplayItem(item));
  const excludedTitles = news.filter((item) => !shouldDisplayItem(item)).map((item) => item.title);
  const html = readFileSync('dist/news/index.html', 'utf8').replaceAll('<!-- -->', '');

  if (news.length > 0) {
    const cutoff = newsDateCutoff(7);
    const recentCount = visibleNews.filter((item) => item.date >= cutoff).length;
    assert.ok(
      html.includes(`Showing ${recentCount} of ${visibleNews.length} articles`),
      'The default list should show eligible stories from the last seven days',
    );
  }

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

test('the stats page counts the same stories as the news page', () => {
  const eligible = loadNewsItems().filter((item) => shouldDisplayItem(item)).length;
  const html = readFileSync('dist/stats/index.html', 'utf8');
  const shown = html.match(/>(\d+)<\/p>\s*<p[^>]*>News Articles</);
  assert.equal(Number(shown?.[1]), eligible);
});
