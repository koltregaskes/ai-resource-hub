/**
 * Benchmark matrix as JSON for the /benchmarks/ comparison widget.
 * The page shell stays small; the ~150KB matrix loads after first paint
 * instead of being inlined into every HTML response twice (props + SSR).
 */
import type { APIRoute } from 'astro';
import { getBenchmarkMatrix } from '../../db/queries';

export const GET: APIRoute = () => {
  const matrix = getBenchmarkMatrix();
  const scoredBenchmarks = matrix.benchmarks.filter((benchmark) =>
    matrix.models.some((model) => model.scores[benchmark.id] !== undefined),
  );
  const body = JSON.stringify({ benchmarks: scoredBenchmarks, models: matrix.models });
  return new Response(body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
