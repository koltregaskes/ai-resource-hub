#!/usr/bin/env npx tsx
import { applyModelFieldEvidence } from './lib/public-model-fields';
import fs from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { findOfficialRelease, isCalendarDay, isOfficialLabUrl, londonDay, readLabNewsExport, selectLabUpdates, type LabUpdate } from './lib/official-release-sources';
import { collectProviderReleaseFeeds } from './lib/provider-release-feeds';
import { reviewedLabUpdates, reviewedReleaseSources } from './lib/reviewed-release-sources';
import { loadRoutedNewsCards } from '../src/data/routed-news';
import { isDiscoveryOnlyModel, type ModelVerification } from '../src/data/model-verification';
import { verifyDiscoveredModel } from './lib/discovered-model-verification';
import { assessBenchmarkProvenance } from '../src/data/benchmark-provenance';
import { findVerifiedBenchmarkScoreEvidence } from './benchmark-score-evidence';
import { getCatalogModelsById } from './model-catalog';

const MODEL_CACHE_PATH = path.join(process.cwd(), 'data', 'pg-cache', 'models.json');
const BENCHMARK_CACHE_PATH = path.join(process.cwd(), 'data', 'pg-cache', 'benchmarks.json');
const BENCHMARK_SCORE_CACHE_PATH = path.join(process.cwd(), 'data', 'pg-cache', 'benchmark_scores.json');
const GENERATED_TS_PATH = path.join(process.cwd(), 'src', 'data', 'model-release-desk.generated.ts');
const PUBLIC_JSON_PATH = path.join(process.cwd(), 'public', 'data', 'model-release-desk.json');
const DRAFT_DIR = path.join(process.cwd(), 'editorial', 'release-drafts');
const RELEASE_WINDOW_DAYS = 120;
const RELATED_STORY_WINDOW_DAYS = 30;

type ReleaseModelRow = {
  id: string;
  name: string;
  provider_id: string;
  provider_name: string;
  provider_colour: string;
  provider_status_url: string | null;
  provider_api_docs_url: string | null;
  released: string | null;
  status: string;
  category: string;
  context_window: number;
  max_output: number;
  quality_score: number | null;
  input_price: number;
  output_price: number;
  open_source: boolean | number;
  api_available: boolean | number;
  modality: string;
  notes: string | null;
  model_verification?: ModelVerification;
  pricing_source: string | null;
  pricing_updated: string | null;
};

type BenchmarkRow = {
  model_id: string;
  benchmark_id: string;
  benchmark_name: string;
  category: string;
  score: number;
  source: string | null;
  source_url: string | null;
  measured_at: string | null;
  higher_is_better: number;
  scale_max: number;
};

type BenchmarkScoreCacheRow = Omit<
  BenchmarkRow,
  'benchmark_name' | 'category' | 'higher_is_better' | 'scale_max'
>;

type BenchmarkDefinitionRow = {
  id: string;
  name: string;
  category: string;
  higher_is_better?: boolean | number | null;
  scale_max?: number | null;
};

type PreviousDesk = {
  generatedAt?: string;
  labUpdates?: Record<string, LabUpdate[]>;
  releases?: Array<{ id: string; firstSeen?: string; officialEvidence?: LabUpdate | null }>;
};

type ReleasePriority = 'high' | 'watch' | 'backfill';
type ReleaseDraftStatus = 'ready_for_editor' | 'needs_research' | 'watch_only';
type ReleaseVerificationState = 'official' | 'discovery_only' | 'unverified';

type RoutedStory = {
  title: string;
  url: string;
  source: string;
  summary: string;
  date: string;
  routingTags: string[];
  sourceTags: string[];
};

type ReleaseBenchmarkHighlight = {
  benchmark_id: string;
  benchmark_name: string;
  category: string;
  score: number;
  scale_max: number;
  source: string;
  sourceUrl: string;
  measuredAt: string;
  evidenceNote: string;
  evidenceState: 'verified-row';
};

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

function normaliseMatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatTokens(tokens: number): string {
  if (!tokens) return 'N/A';
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(tokens % 1_000 === 0 ? 0 : 1)}K`;
  return String(tokens);
}

function formatDate(date: string | null): string {
  if (!date) return 'Unknown';
  return new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' });
}

function daysSince(date: string | null, now = new Date()): number {
  if (!date) return Number.POSITIVE_INFINITY;
  return Math.floor((now.getTime() - new Date(date).getTime()) / (1000 * 60 * 60 * 24));
}

function isoDaysAgo(days: number, now = new Date()): string {
  const date = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

function getAliasNeedles(model: ReleaseModelRow, extraAliases: string[]): string[] {
  return [...new Set([
    model.id,
    model.name,
    ...extraAliases,
  ])]
    .map((value) => normaliseMatchText(value))
    .filter((value) => value.length >= 3);
}

function buildSummary(
  model: ReleaseModelRow,
  officialUrl: string | null,
  verificationState: ReleaseVerificationState,
): string {
  const parts: string[] = [];

  parts.push(`${model.name} is ${model.status === 'preview' ? 'a preview-stage' : 'a currently tracked'} release from ${model.provider_name}.`);

  if (model.open_source) {
    parts.push('It belongs in the open-weight / local-model conversation.');
  } else if (model.api_available) {
    parts.push('It is positioned as an API-available model rather than a local-only release.');
  }

  if (model.context_window > 0) {
    parts.push(`Tracked context window: ${formatTokens(model.context_window)} tokens.`);
  }

  if (model.category === 'llm' && (model.input_price > 0 || model.output_price > 0)) {
    parts.push(`Current tracked pricing: $${model.input_price.toFixed(2)} in / $${model.output_price.toFixed(2)} out per million tokens.`);
  }

  if (model.notes) {
    parts.push(model.notes.trim());
  }

  if (verificationState === 'official' && officialUrl) {
    parts.push('A model-level official source is attached, so this can enter source-first editorial review.');
  } else if (verificationState === 'discovery_only') {
    parts.push('This is a discovery-only record. It must stay on the watchlist until a model-level primary source confirms it.');
  } else {
    parts.push('No model-level primary source is attached yet. Treat this record as unverified.');
  }

  const seen = new Set<string>();
  const sentences: string[] = [];

  for (const part of parts) {
    for (const sentence of part.split(/(?<=[.!?])\s+/)) {
      const trimmed = sentence.trim();
      if (!trimmed) continue;

      const key = trimmed.toLowerCase().replace(/\s+/g, ' ');
      if (seen.has(key)) continue;

      seen.add(key);
      sentences.push(trimmed);
    }
  }

  return sentences.join(' ');
}

function cleanSummaryText(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/â€¦/g, '...')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function readRequiredJsonArray<T>(filePath: string, label: string): T[] {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing ${label} cache: ${filePath}`);
  }
  const rows = JSON.parse(fs.readFileSync(filePath, 'utf8')) as T[];
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`${label} cache contains no rows: ${filePath}`);
  }
  return rows;
}

function buildWhyItMatters(model: ReleaseModelRow, benchmarkCount: number, relatedStoryCount: number): string[] {
  const bullets: string[] = [];

  if (model.status === 'preview') {
    bullets.push('Preview status means the launch narrative matters before long-run benchmark coverage is complete.');
  }

  if (model.open_source) {
    bullets.push('This release matters for open-weight and local-model coverage, not just hosted API buyers.');
  }

  if (benchmarkCount > 0) {
    bullets.push(`There are already ${benchmarkCount} benchmark signal(s) attached, so we can compare claims against measured results quickly.`);
  } else {
    bullets.push('Benchmark coverage is still thin, so the first post should separate launch claims from verified performance.');
  }

  if (relatedStoryCount > 0) {
    bullets.push('Outside coverage exists already, which makes it easier to contrast the official story with early analyst takes.');
  } else {
    bullets.push('This still needs outside coverage gathering, so the editor should expect a source-light draft first.');
  }

  return bullets;
}

function buildChecklist(model: ReleaseModelRow, verificationState: ReleaseVerificationState): string[] {
  const checklist = [
    'Summarise the official launch post and link the primary docs first.',
    'Cross-check any benchmark claims against tracked evals and note gaps clearly.',
    'Confirm pricing, context window, API availability, and local/open-weight status.',
    'Pull early external reactions from trusted analysts, benchmark trackers, or engineering write-ups.',
  ];

  if (verificationState !== 'official') {
    checklist.unshift('Confirm the model exists using a model-level provider source before drafting any release claim.');
  }

  if (model.open_source) {
    checklist.push('Add local-running context: LM Studio, Ollama, GGUF, MLX, or device notes where relevant.');
  }

  if (model.api_available === false || model.api_available === 0) {
    checklist.push('Explain whether this is open-weight, limited preview, or a non-general-availability research release.');
  }

  return checklist;
}

function buildThreadPlan(entry: {
  modelName: string;
  providerName: string;
  openSource: boolean;
  benchmarkCount: number;
  relatedStoryCount: number;
  releaseDate: string | null;
}): string[] {
  const steps = [
    `Lead with the hook: what ${entry.providerName} actually launched with ${entry.modelName}, and why it matters now.`,
    'Follow with the official facts only: availability, context window, pricing, access level, and any stated positioning against the previous family.',
  ];

  if (entry.benchmarkCount > 0) {
    steps.push('Add the benchmark and eval slide next so readers can separate launch claims from measured evidence.');
  } else {
    steps.push('Be explicit that benchmark and eval coverage is still thin, so the first take should stay launch-first rather than overclaiming performance.');
  }

  if (entry.relatedStoryCount > 0) {
    steps.push('Close with early outside reaction and what to watch next, using summaries rather than a bare link dump.');
  } else {
    steps.push('Flag the missing outside reaction lane so the editor knows to top up community or analyst feedback before publish.');
  }

  if (entry.openSource) {
    steps.push('Include the local-model angle: LM Studio, Ollama, GGUF, MLX, or on-device relevance where appropriate.');
  }

  if (entry.releaseDate) {
    steps.push(`Keep the chronology explicit: this release landed on ${formatDate(entry.releaseDate)} and should be framed against the models it is replacing or competing with.`);
  }

  return steps;
}

function scoreRelatedStory(
  model: ReleaseModelRow,
  story: RoutedStory,
  aliasNeedles: string[],
  competingAliases: string[],
): number {
  const text = normaliseMatchText(`${story.title} ${story.summary}`);
  const providerNeedle = normaliseMatchText(model.provider_name);
  const aliasMatched = aliasNeedles.some((alias) => alias.length >= 4 && text.includes(alias));
  const providerMatched = Boolean(providerNeedle && text.includes(providerNeedle));
  const releaseSignal = story.routingTags.some((tag) => (
    tag === 'model_release'
    || tag === 'benchmark'
    || tag === 'evaluation'
    || tag === 'api_update'
    || tag === 'pricing_change'
    || tag === 'open_source'
    || tag === 'research_paper'
  ));

  if (!aliasMatched && !(providerMatched && releaseSignal)) {
    return 0;
  }

  if (!aliasMatched && competingAliases.some((alias) => alias.length >= 4 && text.includes(alias))) {
    return 0;
  }

  let score = 0;

  if (story.sourceTags.length > 0) score += 2;
  if (story.routingTags.includes('model_release')) score += 3;
  if (story.routingTags.includes('benchmark') || story.routingTags.includes('evaluation')) score += 2;
  if (story.routingTags.includes('api_update') || story.routingTags.includes('pricing_change')) score += 1;
  if (providerMatched) score += 1;
  if (aliasMatched) score += 4;

  return score;
}

function buildDraftMarkdown(entry: {
  title: string;
  dek: string;
  fileSlug: string;
  releaseDate: string | null;
  providerName: string;
  modelName: string;
  draftStatus: ReleaseDraftStatus;
  verificationState: ReleaseVerificationState;
  priority: ReleasePriority;
  summary: string;
  whyItMatters: string[];
  checklist: string[];
  threadPlan: string[];
  benchmarkHighlights: ReleaseBenchmarkHighlight[];
  relatedStories: Array<{ title: string; url: string; source: string; date: string; summary: string; routingTags: string[] }>;
  officialUrl: string | null;
  providerDocsUrl: string | null;
}): string {
  const sourceLinks = [
    entry.officialUrl ? `- [Official launch or docs](${entry.officialUrl})` : null,
    entry.providerDocsUrl ? `- [Provider API/docs](${entry.providerDocsUrl})` : null,
    ...entry.relatedStories.map((story) => `- [${story.source}: ${story.title}](${story.url})`),
  ].filter(Boolean);

  return `---
title: "${entry.title}"
slug: "${entry.fileSlug}"
draft_type: "model-release"
status: "${entry.draftStatus}"
verification_state: "${entry.verificationState}"
priority: "${entry.priority}"
model: "${entry.modelName}"
provider: "${entry.providerName}"
release_date: "${entry.releaseDate ?? ''}"
generated_at: "${new Date().toISOString()}"
---

# ${entry.title}

${entry.dek}

## Release summary

${entry.summary}

## Why this matters

${entry.whyItMatters.map((item) => `- ${item}`).join('\n')}

## Benchmarks and evals to mention

${entry.benchmarkHighlights.length > 0
    ? entry.benchmarkHighlights.map((highlight) => (
      `- [${highlight.benchmark_name}: ${highlight.score}${highlight.scale_max > 0 ? ` / ${highlight.scale_max}` : ''}](${highlight.sourceUrl}) (${highlight.source}, measured ${highlight.measuredAt}; verified row evidence)`
    )).join('\n')
    : '- No benchmark signals are attached yet. Keep the copy honest and label this as launch-stage coverage.'}

## Outside coverage and early reactions

${entry.relatedStories.length > 0
    ? entry.relatedStories.map((story) => `- ${story.source} (${story.date}): [${story.title}](${story.url})${story.summary ? ` - ${story.summary}` : ''}`).join('\n')
    : '- No outside coverage is attached yet. Pull analyst, benchmark, or engineering reactions before publish if possible.'}

## Suggested thread / post structure

${entry.threadPlan.map((item, index) => `${index + 1}. ${item}`).join('\n')}

## Editor checklist

${entry.checklist.map((item) => `- ${item}`).join('\n')}

## Sources

${sourceLinks.length > 0 ? sourceLinks.join('\n') : '- Add the official launch source before publishing.'}
`;
}

async function main() {
  const now = new Date();
  const today = londonDay(now);
  const previous: PreviousDesk = fs.existsSync(PUBLIC_JSON_PATH)
    ? JSON.parse(fs.readFileSync(PUBLIC_JSON_PATH, 'utf8'))
    : {};
  const previousDay = previous.generatedAt?.slice(0, 10);
  const previousReleases = new Map(previous.releases?.map(release => [release.id, release]));
  const releaseCutoff = isoDaysAgo(RELEASE_WINDOW_DAYS, now);
  const storyCutoff = isoDaysAgo(RELATED_STORY_WINDOW_DAYS, now);

  const catalogModels = getCatalogModelsById();
  const modelCache = readRequiredJsonArray<ReleaseModelRow>(MODEL_CACHE_PATH, 'model');
  const models = modelCache
    .filter((model) => (
      model.released && isCalendarDay(model.released) && model.released <= today
      && ['active', 'tracking', 'preview'].includes(model.status)
    ))
    .sort((a, b) => (
      (b.released ?? '').localeCompare(a.released ?? '')
      || a.name.localeCompare(b.name)
    ));

  const benchmarkDefinitionById = new Map(
    readRequiredJsonArray<BenchmarkDefinitionRow>(BENCHMARK_CACHE_PATH, 'benchmark definition')
      .map((benchmark) => [benchmark.id, benchmark]),
  );
  const benchmarkRows = readRequiredJsonArray<BenchmarkScoreCacheRow>(
    BENCHMARK_SCORE_CACHE_PATH,
    'benchmark score',
  ).flatMap((score): BenchmarkRow[] => {
    const benchmark = benchmarkDefinitionById.get(score.benchmark_id);
    if (!benchmark) return [];
    return [{
      ...score,
      benchmark_name: benchmark.name,
      category: benchmark.category,
      higher_is_better: benchmark.higher_is_better === false || benchmark.higher_is_better === 0 ? 0 : 1,
      scale_max: Number(benchmark.scale_max ?? 0),
    }];
  });

  const benchmarkMap = new Map<string, BenchmarkRow[]>();
  for (const row of benchmarkRows) {
    if (!benchmarkMap.has(row.model_id)) benchmarkMap.set(row.model_id, []);
    benchmarkMap.get(row.model_id)!.push(row);
  }

  const routedStories = loadRoutedNewsCards(undefined, now).map((story) => ({
    ...story,
    routingTags: story.tags,
    sourceTags: story.tags,
  }));

  const labNewsPath = process.env.AIRH_LAB_NEWS_FILE
    || path.join(homedir(), 'Rooms OS', 'data', 'rooms-os-now', 'status', 'lab-news.json');
  const labNews = process.env.AIRH_LAB_NEWS_FILE || fs.existsSync(labNewsPath)
    ? readLabNewsExport(labNewsPath)
    : [];
  const providerUpdates = process.argv.includes('--official-feeds')
    ? await collectProviderReleaseFeeds(today)
    : [];
  const sourceUpdates = [...providerUpdates, ...labNews, ...routedStories];
  const labUpdates = Object.fromEntries([...new Set(models.map(model => model.provider_id))].sort()
    .map(provider => [provider, selectLabUpdates(provider, [
      ...sourceUpdates, ...(previous.labUpdates?.[provider] ?? []),
    ], today)] as const)
    .filter(([, updates]) => updates.length > 0));
  const releaseCandidates = models.filter((model) => {
    const catalogModel = catalogModels.get(model.id);
    const isTrackedFrontier = Boolean(catalogModel?.frontier);
    return (model.released ?? '') >= releaseCutoff || model.status === 'preview' || isTrackedFrontier;
  });

  const providerAliasMap = new Map<string, Array<{ modelId: string; aliases: string[] }>>();
  for (const model of releaseCandidates) {
    const catalogModel = catalogModels.get(model.id);
    const aliases = getAliasNeedles(model, catalogModel?.aliases ?? []);
    const current = providerAliasMap.get(model.provider_id) ?? [];
    current.push({ modelId: model.id, aliases });
    providerAliasMap.set(model.provider_id, current);
  }

  const officialEvidenceByModel = new Map(models.map(model => {
    const priorEvidence = previousReleases.get(model.id)?.officialEvidence;
    const reviewedEvidence = reviewedReleaseSources.get(model.id);
    const officialEvidence = reviewedEvidence && reviewedEvidence.date <= today
      && isOfficialLabUrl(model.provider_id, reviewedEvidence.url)
      ? reviewedEvidence
      : findOfficialRelease(model, [
        ...(labUpdates[model.provider_id] ?? []),
        ...(priorEvidence ? [priorEvidence] : []),
      ]);
    return [model.id, officialEvidence] as const;
  }));
  const promotedModels = new Map(modelCache.flatMap(raw => {
    const model = verifyDiscoveredModel(raw, officialEvidenceByModel.get(raw.id) ?? null, today);
    if (model === raw) return [];
    if (!raw.model_verification && model.model_verification) {
      console.log(`Verified model ${model.id}: ${model.model_verification.sourceUrl} (checked ${model.model_verification.checkedAt})`);
    }
    return [[model.id, model] as const];
  }));

  const releases = releaseCandidates.map((rawModel) => {
    const model = applyModelFieldEvidence(promotedModels.get(rawModel.id) ?? rawModel);
    const catalogModel = catalogModels.get(model.id);
    const prior = previousReleases.get(model.id);
    const officialEvidence = officialEvidenceByModel.get(model.id) ?? null;
    const officialUrl = officialEvidence?.url ?? model.model_verification?.sourceUrl ?? catalogModel?.officialUrl ?? null;
    const releaseDate = officialEvidence?.date ?? rawModel.released;
    const firstSeen = prior?.firstSeen ?? (prior && previousDay && isCalendarDay(previousDay)
      ? previousDay : today);
    const verificationState: ReleaseVerificationState = officialUrl
      ? 'official'
      : isDiscoveryOnlyModel(model)
        ? 'discovery_only'
        : 'unverified';
    const aliases = getAliasNeedles(model, catalogModel?.aliases ?? []);
    const competingAliases = (providerAliasMap.get(model.provider_id) ?? [])
      .filter((entry) => entry.modelId !== model.id)
      .flatMap((entry) => entry.aliases);
    const benchmarkHighlights: ReleaseBenchmarkHighlight[] = [...(benchmarkMap.get(model.id) ?? [])]
      .flatMap((row) => {
        const evidence = findVerifiedBenchmarkScoreEvidence(row);
        const provenance = assessBenchmarkProvenance(
          row,
          { id: row.benchmark_id, url: null },
        );
        if (!evidence || !provenance.rankable) return [];

        return [{ row, evidence }];
      })
      .sort((a, b) => {
        const aScore = a.row.scale_max > 0 ? a.row.score / a.row.scale_max : a.row.score;
        const bScore = b.row.scale_max > 0 ? b.row.score / b.row.scale_max : b.row.score;
        return bScore - aScore || a.row.benchmark_name.localeCompare(b.row.benchmark_name);
      })
      .slice(0, 5)
      .map(({ row, evidence }) => ({
        benchmark_id: row.benchmark_id,
        benchmark_name: row.benchmark_name,
        category: row.category,
        score: row.score,
        scale_max: row.scale_max,
        source: evidence.source,
        sourceUrl: evidence.sourceUrl,
        measuredAt: evidence.measuredAt,
        evidenceNote: evidence.evidenceNote,
        evidenceState: 'verified-row' as const,
      }));

    const relatedStories = routedStories
      .map((story) => ({
        ...story,
        relatedScore: scoreRelatedStory(model, story, aliases, competingAliases),
      }))
      .filter((story) => story.relatedScore > 0 && story.date >= (model.released ?? storyCutoff))
      .sort((a, b) => b.relatedScore - a.relatedScore || b.date.localeCompare(a.date))
      .slice(0, 6)
      .map((story) => ({
        title: story.title,
        url: story.url,
        source: story.source,
        date: story.date,
        summary: cleanSummaryText(story.summary),
        routingTags: story.routingTags,
      }));

    const ageDays = daysSince(releaseDate, now);
    const priority: ReleasePriority = ageDays <= 21 || model.status === 'preview'
      ? 'high'
      : ageDays <= 60
        ? 'watch'
        : 'backfill';
    const draftStatus: ReleaseDraftStatus = verificationState !== 'official'
      ? 'watch_only'
      : relatedStories.length > 0 || benchmarkHighlights.length > 0
        ? 'ready_for_editor'
        : 'needs_research';
    const fileSlug = `${model.released ?? now.toISOString().slice(0, 10)}-${slugify(model.name)}-release-brief`;
    const dek = `${model.provider_name}'s ${model.name} is on the release desk with ${relatedStories.length} related ${relatedStories.length === 1 ? 'story' : 'stories'} and ${benchmarkHighlights.length} benchmark signal${benchmarkHighlights.length === 1 ? '' : 's'} to review.`;
    const summary = buildSummary(model, officialUrl, verificationState);
    const whyItMatters = buildWhyItMatters(model, benchmarkHighlights.length, relatedStories.length);
    const checklist = buildChecklist(model, verificationState);
    const threadPlan = buildThreadPlan({
      modelName: model.name,
      providerName: model.provider_name,
      openSource: Boolean(model.open_source),
      benchmarkCount: benchmarkHighlights.length,
      relatedStoryCount: relatedStories.length,
      releaseDate,
    });
    const draftPath = path.relative(process.cwd(), path.join(DRAFT_DIR, `${fileSlug}.md`)).replace(/\\/g, '/');

    return {
      id: model.id,
      fileSlug,
      modelName: model.name,
      providerId: model.provider_id,
      providerName: model.provider_name,
      providerColour: model.provider_colour,
      releaseDate,
      releaseDateLabel: formatDate(releaseDate),
      catalogueReleaseDate: rawModel.released,
      firstSeen,
      officialSourceDate: officialEvidence?.date ?? null,
      officialEvidence,
      ageDays,
      status: rawModel.status,
      category: rawModel.category,
      fieldStates: model.field_states,
      verificationState,
      priority,
      draftStatus,
      officialUrl,
      providerStatusUrl: model.provider_status_url,
      providerDocsUrl: model.provider_api_docs_url,
      openSource: model.open_source == null ? null : Boolean(model.open_source),
      openSourceState: model.field_states.open_source ?? 'unreviewed',
      apiAvailable: model.api_available == null ? null : Boolean(model.api_available),
      apiAvailableState: model.field_states.api_available ?? 'unreviewed',
      modality: model.modality,
      contextWindow: model.context_window,
      contextWindowState: model.field_states.context_window ?? 'unreviewed',
      maxOutput: model.max_output,
      maxOutputState: model.field_states.max_output ?? 'unreviewed',
      qualityScore: null,
      qualityScoreState: 'suppressed_untraceable' as const,
      inputPrice: model.input_price,
      inputPriceState: model.field_states.input_price ?? 'unreviewed',
      outputPrice: model.output_price,
      outputPriceState: model.field_states.output_price ?? 'unreviewed',
      pricingSource: model.pricing_source,
      pricingUpdated: model.pricing_updated,
      tokenPriceCitation: model.token_price_citation,
      summary,
      dek,
      whyItMatters,
      checklist,
      threadPlan,
      benchmarkHighlights,
      relatedStories,
      draftPath,
      benchmarkCount: benchmarkHighlights.length,
      storyCount: relatedStories.length,
      sourceCount: relatedStories.length + (officialUrl ? 1 : 0),
    };
  }).sort((a, b) => {
    return (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '')
      || a.modelName.localeCompare(b.modelName);
  });

  fs.mkdirSync(path.dirname(GENERATED_TS_PATH), { recursive: true });
  fs.mkdirSync(path.dirname(PUBLIC_JSON_PATH), { recursive: true });
  fs.mkdirSync(DRAFT_DIR, { recursive: true });
  for (const file of process.argv.includes('--public-only') ? [] : fs.readdirSync(DRAFT_DIR)) {
    if (file.endsWith('.md')) {
      fs.unlinkSync(path.join(DRAFT_DIR, file));
    }
  }

  const releaseDesk = {
    generatedAt: now.toISOString(),
    releaseWindowDays: RELEASE_WINDOW_DAYS,
    relatedStoryWindowDays: RELATED_STORY_WINDOW_DAYS,
    newestVerifiedRelease: releases.find(release => release.verificationState === 'official')?.releaseDate ?? null,
    newestCatalogueRelease: models[0]?.released ?? null,
    labUpdates: Object.fromEntries([...new Set(models.map(model => model.provider_id))].sort()
      .map(provider => [provider, selectLabUpdates(provider, [
        ...(labUpdates[provider] ?? []), ...reviewedLabUpdates, ...reviewedReleaseSources.values(),
      ], today).slice(0, 12)] as const)
      .filter(([, updates]) => updates.length > 0)),

    stats: {
      totalReleases: releases.length,
      highPriority: releases.filter((release) => release.priority === 'high').length,
      readyForEditor: releases.filter((release) => release.draftStatus === 'ready_for_editor').length,
      officiallyVerified: releases.filter((release) => release.verificationState === 'official').length,
      watchOnly: releases.filter((release) => release.draftStatus === 'watch_only').length,
      openSource: releases.filter((release) => release.openSource).length,
    },
    releases,
  };

  fs.writeFileSync(
    GENERATED_TS_PATH,
    `export const modelReleaseDesk = ${JSON.stringify(releaseDesk, null, 2)} as const;\n\nexport type ModelReleaseDesk = typeof modelReleaseDesk;\n`,
    'utf8',
  );
  fs.writeFileSync(PUBLIC_JSON_PATH, JSON.stringify(releaseDesk, null, 2), 'utf8');
  if (promotedModels.size > 0) {
    const modelCacheTempPath = MODEL_CACHE_PATH + '.tmp';
    fs.writeFileSync(modelCacheTempPath, JSON.stringify(
      modelCache.map(model => promotedModels.get(model.id) ?? model), null, 2,
    ), 'utf8');
    fs.renameSync(modelCacheTempPath, MODEL_CACHE_PATH);
  }

  for (const release of process.argv.includes('--public-only') ? [] : releases) {
    const markdown = buildDraftMarkdown({
      title: `${release.modelName}: release brief`,
      dek: release.dek,
      fileSlug: release.fileSlug,
      releaseDate: release.releaseDate,
      providerName: release.providerName,
      modelName: release.modelName,
      draftStatus: release.draftStatus,
      verificationState: release.verificationState,
      priority: release.priority,
      summary: release.summary,
      whyItMatters: release.whyItMatters,
      checklist: release.checklist,
      threadPlan: release.threadPlan,
      benchmarkHighlights: release.benchmarkHighlights,
      relatedStories: release.relatedStories,
      officialUrl: release.officialUrl,
      providerDocsUrl: release.providerDocsUrl,
    });
    fs.writeFileSync(path.join(DRAFT_DIR, `${release.fileSlug}.md`), markdown, 'utf8');
  }

  console.log(`Generated release desk: ${GENERATED_TS_PATH}`);
  console.log(`Published release desk JSON: ${PUBLIC_JSON_PATH}`);
  if (!process.argv.includes('--public-only')) console.log(`Editorial drafts refreshed: ${releases.length}`);
}

main();
