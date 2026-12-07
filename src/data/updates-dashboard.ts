import { loadNewsItems } from './news-digests';

import { getBenchmarkScores, getLastScrapeTime, getRecentModels } from '../db/queries';
import { benchmarkFreshness } from './benchmark-freshness';
import { getAiMilestonesOverview } from './ai-milestones';
import { getProviderStatusSnapshot } from './provider-status';
import { normaliseDateTime } from './hub-dashboard';
import { getAvailabilityOverview, getAvailabilityRows } from './model-availability';

export interface UpdateHighlight {
  title: string;
  detail: string;
  href: string | null;
  date: string | null;
}

export interface UpdateCategoryCard {
  id: string;
  label: string;
  cadence: string;
  automation: 'Automated' | 'Manual' | 'Mixed';
  status: 'healthy' | 'manual' | 'watch';
  href: string;
  summary: string;
  sources: string[];
  note?: string;
  lastRefreshed: string | null;
  highlights: UpdateHighlight[];
}

function sourceDate(value: string | null | undefined): string | null {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : normaliseDateTime(value);
}

function latestDateTime(...values: Array<string | null | undefined>): string | null {
  const timestamps = values
    .map(sourceDate)
    .filter((value): value is string => Boolean(value))
    .sort((a, b) => Date.parse(b) - Date.parse(a));

  return timestamps[0] ?? null;
}

function formatRoute(basePath: string, route: string): string {
  return `${basePath}${route.replace(/^\//, '')}`;
}

function scrapeHighlights(
  entries: Array<{
    title: string;
    detail: string;
    href: string;
    date: string | null;
  }>,
): UpdateHighlight[] {
  return entries
    .map((entry) => ({
      ...entry,
      date: normaliseDateTime(entry.date),
    }))
    .filter((entry) => Boolean(entry.date))
    .slice(0, 3);
}

export function getUpdatesDashboard(basePath = '/'): UpdateCategoryCard[] {
  const availabilityOverview = getAvailabilityOverview();
  const availabilityHighlights = getAvailabilityRows()
    .slice(0, 3)
    .map((entry) => ({
      title: entry.label,
      detail: `${entry.scope === 'model' ? 'Model-specific' : 'Provider baseline'} rule for ${entry.matchingModelCount} tracked ${entry.matchingModelCount === 1 ? 'model' : 'models'} on ${entry.surfaceLabel}.`,
      href: formatRoute(basePath, '/availability/'),
      date: normaliseDateTime(entry.lastVerified),
    }));
  const milestoneOverview = getAiMilestonesOverview();
  const providerStatus = getProviderStatusSnapshot();
  const recentNews = loadNewsItems().slice(0, 3).map((item) => ({
    title: item.title,
    detail: `${item.source} (${item.category})`,
    href: item.url,
    date: sourceDate(item.publishedAt),
  }));
  const recentModels = getRecentModels(3).map((model) => ({
    title: model.name,
    detail: `${model.provider} is in the current tracked model set.`,
    href: formatRoute(basePath, `/models/${model.id}/`),
    date: sourceDate(model.released),
  }));
  const recentStatuses = providerStatus.providers.filter(provider => provider.lastCheckedAt && provider.fetchState === 'live').slice(0, 3).map((provider) => ({
    title: provider.name,
    detail: provider.overallLabel,
    href: provider.statusPageUrl,
    date: normaliseDateTime(provider.lastCheckedAt),
  }));
  const milestoneHighlights = [
    milestoneOverview.todayMilestones[0]
      ? {
          title: milestoneOverview.todayMilestones[0].title,
          detail: `${milestoneOverview.todayMilestones[0].anniversaryYears}-year anniversary.`,
          href: formatRoute(basePath, '/milestones/'),
          date: milestoneOverview.todayMilestones[0].nextOccurrenceIso.slice(0, 10),
        }
      : null,
    milestoneOverview.nextMilestone
      ? {
          title: milestoneOverview.nextMilestone.title,
          detail: 'Upcoming anniversary.',
          href: formatRoute(basePath, '/milestones/'),
          date: milestoneOverview.nextMilestone.nextOccurrenceIso.slice(0, 10),
        }
      : null,
  ].filter((item): item is { title: string; detail: string; href: string; date: string | null } => Boolean(item));

  const pricingUpdates = scrapeHighlights([
    {
      title: 'OpenRouter pricing refresh',
      detail: 'Pulled live routed endpoint pricing and model discovery data.',
      href: formatRoute(basePath, '/compare/llm/'),
      date: getLastScrapeTime('pricing:openrouter'),
    },
  ]);

  const benchmarkMeasuredAt = benchmarkFreshness(getBenchmarkScores(), []).measuredAt;
  const benchmarkUpdates = scrapeHighlights([
    {
      title: 'Latest dated benchmark result',
      detail: 'The date the result was measured.',
      href: formatRoute(basePath, '/benchmarks/'),
      date: benchmarkMeasuredAt,
    },
  ]);

  return [
    {
      id: 'milestones',
      label: 'AI milestones',
      cadence: 'Curated updates as research lands',
      automation: 'Mixed',
      status: milestoneOverview.trackingMilestonesCount > 0 ? 'watch' : 'healthy',
      href: formatRoute(basePath, '/milestones/'),
      summary: 'Keep major launch dates, lab founding dates, and historical AI milestones usable without faking precision where the sourcing is weak.',
      sources: [
        'Official launch posts, model cards, and company pages',
        'Official registry and filing sources where available',
        'Selective secondary reporting only when official chronology is weak',
      ],
      lastRefreshed: null,
      highlights: milestoneHighlights,
    },
    {
      id: 'availability',
      label: 'Regional availability',
      cadence: 'Manual review with official-source refresh',
      automation: 'Mixed',
      status: 'manual',
      href: formatRoute(basePath, '/availability/'),
      summary: 'Track where models, apps, and API surfaces are officially available so launch coverage does not assume every market has access.',
      sources: [
        'Official support-country and region-availability pages',
        'Product FAQs and help-center coverage for country restrictions',
        'Official docs and product availability notices',
      ],
      note: 'Check the linked provider documentation for current country and platform availability.',
      lastRefreshed: availabilityOverview.latestVerification,
      highlights: availabilityHighlights,
    },
    {
      id: 'models',
      label: 'Models and releases',
      cadence: 'Hourly automated refresh',
      automation: 'Mixed',
      status: 'healthy',
      href: formatRoute(basePath, '/new/'),
      summary: 'Watch new model names, release desk entries, and tracked provider catalog changes as close to launch as possible.',
      sources: [
        'Official provider docs, changelogs, and model pages',
        'OpenRouter model discovery and routed catalog deltas',
        'Manual social watch for launch timing, then official-source verification',
      ],
      lastRefreshed: latestDateTime(...recentModels.map(model => model.date)),
      highlights: recentModels,
    },
    {
      id: 'benchmarks',
      label: 'Benchmarks and evals',
      cadence: 'Hourly collection attempts; measurement dates vary',
      automation: 'Automated',
      status: 'watch',
      href: formatRoute(basePath, '/benchmarks/'),
      summary: 'Only exact dated evidence is eligible for public comparison. Cached inputs and successful collection attempts do not establish current measurements.',
      sources: [
        'Epoch AI’s dated benchmark runs',
        'DuelLab GameBench 2’s ranked match results',
        'Ship Sense’s dated product-judgement scores',
        'Research repositories and public eval feeds where intended for reuse',
      ],
      lastRefreshed: benchmarkMeasuredAt,
      highlights: benchmarkUpdates,
    },
    {
      id: 'pricing',
      label: 'Pricing and value',
      cadence: 'Hourly automated refresh',
      automation: 'Automated',
      status: 'healthy',
      href: formatRoute(basePath, '/compare/llm/'),
      summary: 'Track provider pricing and value signals from official pages first, with routed API pricing used as the fastest discovery layer.',
      sources: [
        'Official provider pricing pages (hand-checked into the model catalogue, not fetched)',
        'Provider APIs and model catalogs where pricing is exposed',
        'OpenRouter price index for discovery and cross-checking',
      ],
      lastRefreshed: latestDateTime(...pricingUpdates.map(update => update.date)),
      highlights: pricingUpdates,
    },
    {
      id: 'news',
      label: 'News and release watch',
      cadence: 'After each central news export',
      automation: 'Mixed',
      status: 'watch',
      href: formatRoute(basePath, '/news/'),
      summary: 'Use AI news to catch launches, benchmarks, evals, and pricing chatter quickly, but do not let it outrank official provider sources.',
      sources: [
        'Official blogs, newsroom pages, and public AI-focused feeds',
        'Manual social monitoring where terms permit or official API access exists',
      ],
      lastRefreshed: latestDateTime(...recentNews.map(item => item.date)),
      highlights: recentNews,
    },
    {
      id: 'status',
      label: 'Provider status',
      cadence: 'Hourly automated refresh',
      automation: 'Automated',
      status: 'healthy',
      href: formatRoute(basePath, '/status/'),
      summary: 'Keep official provider status pages in one place so outages and degraded APIs are visible without opening every lab dashboard manually.',
      sources: [
        'Official status page APIs, RSS feeds, and incident pages',
        'Provider-specific status pages linked from the hub',
      ],
      lastRefreshed: latestDateTime(...recentStatuses.map(provider => provider.date)),
      highlights: recentStatuses,
    },
    {
      id: 'guides',
      label: 'Guides and learning',
      cadence: 'Manual editorial review',
      automation: 'Manual',
      status: 'manual',
      href: formatRoute(basePath, '/guides/'),
      summary: 'Guides cover practical AI skills, model choice and key terms.',
      sources: [
        'Official provider documentation',
        'Public research and educational references',
      ],
      lastRefreshed: null,
      highlights: [
        { title: 'AI Academy', detail: 'Start with the foundations.', href: formatRoute(basePath, '/academy/'), date: null },
        { title: 'Glossary', detail: 'Look up AI terms.', href: formatRoute(basePath, '/glossary/'), date: null },
      ],
    },
  ];
}
