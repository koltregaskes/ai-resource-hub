import { getProviderStatusSnapshot } from '../../data/provider-status';

export function GET() {
  const snapshot = getProviderStatusSnapshot();
  const checkedAt = snapshot.providers.flatMap((provider) => provider.fetchState === 'live' && provider.lastCheckedAt ? [provider.lastCheckedAt] : []).sort().at(-1);
  return Response.json({ snapshotGeneratedAt: snapshot.generatedAt, newestSuccessfulCheckAt: checkedAt ?? null });
}
