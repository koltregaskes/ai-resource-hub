import { getSearchIndex } from '../../data/search-index';

export function GET() {
  const rawBase = import.meta.env.BASE_URL;
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  return Response.json(getSearchIndex(base));
}
