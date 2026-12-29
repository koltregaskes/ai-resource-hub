import { modelReleaseDesk } from './model-release-desk.generated';

export type TrackedRelease = (typeof modelReleaseDesk.releases)[number];
type LabUpdate = { title: string; date: string; url: string };

const ukDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London',
});
export const formatReleaseDay = (date: string) => ukDate.format(new Date(date));
export const confirmedReleases = modelReleaseDesk.releases.filter(
  release => release.verificationState === 'official' && release.officialUrl,
);
const labUpdates: Record<string, readonly LabUpdate[]> = modelReleaseDesk.labUpdates;

export function getLabActivity(provider: string, limit: number) {
  return {
    releases: modelReleaseDesk.releases.filter(release => release.providerId === provider).slice(0, limit),
    updates: (labUpdates[provider] ?? []).slice(0, limit),
  };
}
