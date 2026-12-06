import { readRoutedNewsSnapshot } from '../../data/routed-news';

export function GET() {
  const feed = readRoutedNewsSnapshot();
  return Response.json({
    generated: feed?.generated ?? null,
    newestStoryAt: feed?.articles[0]?.date ?? null,
    articleCount: feed?.articles.length ?? 0,
  });
}
