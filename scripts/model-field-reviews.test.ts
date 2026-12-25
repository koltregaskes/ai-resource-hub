import { getModelBenchmarks, getModels, getModelsByCategory, getProviderById, getPublicModelsByCategory, getRecentModels } from '../src/db/pg-cache';
import { getLatestActivities } from '../src/data/hub-dashboard';
import { formatReleaseDay } from '../src/data/release-desk';
import { todayUtcIso } from '../src/data/model-prices';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parse } from 'parse5';
import december2026Reviews from './model-field-reviews-2026-12.json';
import { MODEL_FIELD_REVIEWS, MODEL_PAGE_REVIEWS, getReviewedCatalogEntries, type FieldEvidence, type ModelFieldReview } from './lib/model-field-reviews';
import { isCalendarDay, isOfficialLabUrl } from './lib/official-release-sources';
import { reviewedReleaseSources } from './lib/reviewed-release-sources';
import { findCatalogModelByAlias, VERIFIED_MODEL_CATALOG } from './model-catalog';

// Critical #89 corrections; #91 extends this set with the remaining review records; #614 adds the two non-pageOnly Mistral 5 records.
const expected = ["mistral-5-flash","mistral-5-nano","command-a-plus","deepseek-v4-flash-vision-exp","deepseek-v4-pro-0813","gemini-4-argon","gemini-nano-banana-2.1","gemini-omni-1.1-flash","gemini-omni-1.2-flash","glm-5.3-flashx","glm-5.3-flashx-legal","glm-5.3-prime","minimax-m3.1-flash","mistral-large-4-0","muse-ember","muse-spark-1.1","muse-spark-1.2","muse-spark-1.2-contributor","muse-spark-1.3","muse-spark-1.3-contributor","muse-spark-open","muse-wonder","nemotron-3.5-lightning","nemotron-3.5-super-vl","qwen3.7-flash","qwen3.8-2.4t-a95b","qwen3.8-flash","qwen3.8-max-prime","qwen3.8-omni-flash"];
const hub614DecemberIds = ['claude-opus-5.6', 'claude-sonnet-5.6', 'gemini-helium', 'mistral-5-flash', 'mistral-5-nano'] as const;
const outOfScopeDecemberIds = ['gpt-6.2-cyber', 'muse-glimmer-1.5'] as const;
const creativeBatch = [
  { id: 'elevenlabs-v4', alias: 'eleven_v4', released: null },
  { id: 'ideogram-4', alias: 'ideogram-v4', released: null },
  { id: 'ideogram-4.6', alias: 'ideogram-4-6', released: '2026-11-19' },
  { id: 'kling-4', alias: null, released: '2026-10-15' },
  { id: 'seedance-2.5', alias: 'doubao-seedance-2-5-260628', released: '2026-07-31' },
  { id: 'seedance-2.5-flash', alias: 'doubao-seedance-2-5-flash-261115', released: null },
  { id: 'seedream-5-pro', alias: 'doubao-seedream-5-0-pro-260628', released: '2026-07-08' },
  { id: 'seedream-5.5', alias: 'doubao-seedream-5-5-261028', released: '2026-11-09' },
  { id: 'suno-v5.5', alias: null, released: '2026-03-26' },
];

const PROVIDER_VENDOR_HOSTS: Record<string, readonly string[]> = {
  alibaba: ['www.alibabacloud.com', 'help.aliyun.com'],
  anthropic: ['platform.claude.com', 'www.anthropic.com'],
  bytedance: ['seed.bytedance.com', 'docs.volcengine.com'],
  cohere: ['docs.cohere.com'],
  deepseek: ['api-docs.deepseek.com'],
  elevenlabs: ['elevenlabs.io'],
  google: ['ai.google.dev', 'blog.google', 'deepmind.google', 'docs.cloud.google.com'],
  ideogram: ['ideogram.ai', 'developer.ideogram.ai'],
  kling: ['kuaishou.gcs-web.com'],
  meta: ['ai.meta.com', 'dev.meta.ai', 'research.meta.ai'],
  minimax: ['platform.minimax.io', 'www.minimax.io', 'code.minimax.io'],
  mistral: ['mistral.ai', 'docs.mistral.ai'],
  nvidia: ['blogs.nvidia.com'],
  openai: ['openai.com', 'developers.openai.com', 'help.openai.com'],
  suno: ['suno.com'],
  zhipu: ['docs.z.ai'],
};

const PROVIDER_GITHUB_OWNERS: Record<string, readonly string[]> = {
  minimax: ['minimax-ai'],
};

const UNVERIFIED_DISCOVERY_PROVIDERS: Record<string, string> = {
  'qwen3.8-max-prime': 'alibaba',
  'glm-5.3-prime': 'zhipu',
};

const STRING_FIELDS = new Set([
  'name', 'providerId', 'apiId', 'knowledgeCutoff', 'modality',
  'status', 'category', 'currency', 'pricingUnit', 'pricingConditions',
]);
const POSITIVE_INT_FIELDS = new Set(['contextWindow', 'maxInput', 'maxOutput']);
const BOOLEAN_FIELDS = new Set(['openSource', 'apiAvailable']);
const RATE_FIELDS = new Set(['inputPrice', 'outputPrice', 'cachedInputPrice', 'cacheWritePrice']);
const PRICING_FIELDS = new Set([...RATE_FIELDS, 'currency', 'pricingUnit', 'pricingConditions']);

function assertApprovedVendorUrl(provider: string, rawUrl: string, context: string) {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    assert.fail(`${context}: invalid URL ${rawUrl}`);
  }
  assert.equal(url.protocol, 'https:', `${context}: non-https URL ${rawUrl}`);
  assert.equal(url.username, '', `${context}: URL credentials forbidden`);
  assert.equal(url.password, '', `${context}: URL credentials forbidden`);
  assert.equal(url.port, '', `${context}: URL port forbidden`);
  assert.notEqual(url.pathname, '/', `${context}: bare domain root is not a model source`);
  if (url.hostname === 'github.com') {
    const [, owner, repo] = url.pathname.toLowerCase().split('/');
    assert.ok(Boolean(repo) && (PROVIDER_GITHUB_OWNERS[provider] ?? []).includes(owner), `${context}: unapproved GitHub namespace ${rawUrl} for ${provider}`);
    return;
  }
  const allowed = PROVIDER_VENDOR_HOSTS[provider];
  assert.ok(allowed && allowed.includes(url.hostname), `${context}: unapproved host ${url.hostname} for provider ${provider}`);
}

function assertCheckedCalendarDay(value: string, today: string, context: string) {
  assert.ok(isCalendarDay(value), `${context}: invalid calendar date ${value}`);
  assert.ok(value <= today, `${context}: future date ${value} > ${today}`);
}

function validateReviewRecordProvenance(row: ModelFieldReview, today: string) {
  const providerField = row.fields.providerId;
  assert.ok(providerField, `${row.id}: missing providerId field`);
  const provider = providerField.verification === 'verified'
    ? String(providerField.value)
    : UNVERIFIED_DISCOVERY_PROVIDERS[row.id];
  assert.ok(provider && PROVIDER_VENDOR_HOSTS[provider], `${row.id}: unknown provider ${String(providerField.value)}`);

  for (const [key, field] of Object.entries(row.fields)) {
    const ctx = `${row.id} ${key}`;
    assertApprovedVendorUrl(provider, field.sourceUrl, ctx);
    assertCheckedCalendarDay(field.checkedAt, today, ctx);
    if (field.reason !== undefined) {
      assert.ok(typeof field.reason === 'string' && field.reason.trim().length > 0, `${ctx}: empty reason`);
    }
    if (field.verification === 'verified') {
      assert.notEqual(field.value, null, `${ctx}: verified value cannot be null`);
      if (key === 'released') {
        assert.ok(typeof field.value === 'string' && isCalendarDay(field.value), `${ctx}: released must be a valid calendar day`);
      } else if (STRING_FIELDS.has(key)) {
        assert.ok(typeof field.value === 'string' && field.value.trim().length > 0, `${ctx}: must be a non-empty string`);
      } else if (POSITIVE_INT_FIELDS.has(key)) {
        assert.ok(typeof field.value === 'number' && Number.isInteger(field.value) && field.value > 0, `${ctx}: must be a positive integer`);
      } else if (BOOLEAN_FIELDS.has(key)) {
        assert.equal(typeof field.value, 'boolean', `${ctx}: must be a boolean`);
      } else if (RATE_FIELDS.has(key)) {
        assert.ok(typeof field.value === 'number' && Number.isFinite(field.value) && field.value >= 0, `${ctx}: must be a finite non-negative number`);
      } else {
        assert.fail(`${ctx}: unexpected review field key`);
      }
    } else {
      assert.equal(field.verification, 'unverified', `${ctx}: verification must be verified or unverified`);
      assert.equal(field.value, null, `${ctx}: unverified value must be null`);
      assert.ok(typeof field.reason === 'string' && field.reason.trim().length > 0, `${ctx}: unverified field requires a non-empty reason`);
    }
  }

  if (row.successor) {
    assertApprovedVendorUrl(provider, row.successor.sourceUrl, `${row.id} successor`);
    assertCheckedCalendarDay(row.successor.checkedAt, today, `${row.id} successor`);
  }
  if (row.pricingEffective) {
    assertApprovedVendorUrl(provider, row.pricingEffective.sourceUrl, `${row.id} pricingEffective`);
    assertCheckedCalendarDay(row.pricingEffective.date, today, `${row.id} pricingEffective`);
  }
  for (const [idx, claim] of (row.claims ?? []).entries()) {
    assertApprovedVendorUrl(provider, claim.sourceUrl, `${row.id} claim[${idx}]`);
    assertCheckedCalendarDay(claim.checkedAt, today, `${row.id} claim[${idx}] checkedAt`);
    assertCheckedCalendarDay(claim.reportedAt, today, `${row.id} claim[${idx}] reportedAt`);
  }
  for (const [idx, item] of (row.availability ?? []).entries()) {
    assert.ok(item.surface.trim().length > 0 && item.value.trim().length > 0, `${row.id} availability[${idx}] empty text`);
    assertApprovedVendorUrl(provider, item.sourceUrl, `${row.id} availability[${idx}]`);
    assertCheckedCalendarDay(item.checkedAt, today, `${row.id} availability[${idx}]`);
    for (const [qIdx, q] of (item.qualifiers ?? []).entries()) {
      assert.ok(q.text.trim().length > 0, `${row.id} availability[${idx}].qualifiers[${qIdx}] empty text`);
      assertApprovedVendorUrl(provider, q.sourceUrl, `${row.id} availability[${idx}].qualifiers[${qIdx}]`);
      assertCheckedCalendarDay(q.checkedAt, today, `${row.id} availability[${idx}].qualifiers[${qIdx}]`);
    }
  }
  if (row.independentResults) {
    const url = new URL(row.independentResults.sourceUrl);
    assert.equal(url.protocol, 'https:', `${row.id} independentResults https`);
    assertCheckedCalendarDay(row.independentResults.checkedAt, today, `${row.id} independentResults`);
  }
}

type DomNode = {
  nodeName?: string;
  tagName?: string;
  value?: string;
  attrs?: { name: string; value: string }[];
  childNodes?: DomNode[];
};

const attr = (node: DomNode, name: string) => node.attrs?.find(entry => entry.name === name)?.value;
const fullText = (node: DomNode): string => node.value ?? (node.childNodes ?? []).map(fullText).join('').replace(/\s+/g, ' ');
const directText = (node: DomNode): string =>
  (node.childNodes ?? [])
    .filter(child => child.nodeName === '#text')
    .map(child => child.value ?? '')
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

function findNode(node: DomNode, predicate: (n: DomNode) => boolean): DomNode | undefined {
  if (predicate(node)) return node;
  for (const child of node.childNodes ?? []) {
    const match = findNode(child, predicate);
    if (match) return match;
  }
  return undefined;
}

function findAllNodes(node: DomNode, predicate: (n: DomNode) => boolean, out: DomNode[] = []): DomNode[] {
  if (predicate(node)) out.push(node);
  for (const child of node.childNodes ?? []) findAllNodes(child, predicate, out);
  return out;
}

function requireSection(node: DomNode, key: string, value = '', context = ''): DomNode {
  const found = findNode(node, current => attr(current, key) === value);
  assert.ok(found, `${context ? context + ': ' : ''}missing [${key}="${value}"]`);
  return found;
}

function expectedFieldDisplay(row: ModelFieldReview, key: string, value: FieldEvidence['value']): string {
  if (value === null) return 'Unverified';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (key === 'released' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return formatReleaseDay(value);
  if (key === 'providerId') return getProviderById(String(value))?.name ?? String(value);
  if (key === 'modality' && typeof value === 'string') return value.split(',').map(item => item.trim()).join(', ');
  if (RATE_FIELDS.has(key) && typeof value === 'number') {
    const currency = row.fields.currency?.value;
    const unit = row.fields.pricingUnit?.value;
    const amount = currency === 'USD'
      ? '$' + value.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 8 })
      : [currency, value].filter(part => part != null).join(' ');
    return unit ? `${amount} ${unit}` : amount;
  }
  return typeof value === 'number' ? value.toLocaleString('en-GB') : String(value);
}

function matchesGroupSource(field: FieldEvidence, groupSource: FieldEvidence): boolean {
  return field.sourceUrl === groupSource.sourceUrl
    && field.checkedAt === groupSource.checkedAt
    && field.verification === groupSource.verification;
}

function assertDomEvidence(container: DomNode, evidence: { sourceUrl: string; checkedAt: string }, context: string) {
  const link = findNode(container, n => n.tagName === 'a' && attr(n, 'href') === evidence.sourceUrl);
  assert.ok(link, `${context}: missing <a href="${evidence.sourceUrl}">`);
  const timeEl = findNode(container, n => n.tagName === 'time' && attr(n, 'datetime') === evidence.checkedAt);
  assert.ok(timeEl, `${context}: missing <time datetime="${evidence.checkedAt}">`);
  assert.equal(fullText(timeEl).trim(), evidence.checkedAt, `${context}: <time> text mismatch`);
}

function validateBuiltModelPageDom(row: ModelFieldReview, html: string) {
  const page = parse(html) as unknown as DomNode;
  const specSource = row.fields.name;
  const pricingEntries = Object.entries(row.fields).filter(([key]) => PRICING_FIELDS.has(key));
  const priceSource = pricingEntries.find(([key]) => key === 'inputPrice')?.[1] ?? pricingEntries[0]?.[1];

  for (const [key, field] of Object.entries(row.fields)) {
    const ctx = `${row.id} DOM [${key}]`;
    const entry = requireSection(page, 'data-model-field', key, ctx);
    assert.equal(attr(entry, 'data-verification'), field.verification, `${ctx}: data-verification mismatch`);
    const valueCell = findNode(entry, n => n.tagName === 'dd' || n.tagName === 'td');
    assert.ok(valueCell, `${ctx}: missing dd/td value container`);
    assert.equal(directText(valueCell), expectedFieldDisplay(row, key, field.value), `${ctx}: primary rendered value mismatch`);
    if (field.reason) {
      const spans = findAllNodes(valueCell, n => n.tagName === 'span').map(n => fullText(n).trim());
      assert.ok(spans.includes(field.reason.replace(/\s+/g, ' ').trim()), `${ctx}: missing rendered reason`);
    }
    const isPricing = PRICING_FIELDS.has(key);
    const groupSource = isPricing ? priceSource! : specSource;
    const groupAttr = isPricing ? 'data-pricing-source' : 'data-spec-source';
    if (!matchesGroupSource(field, groupSource)) {
      assertDomEvidence(valueCell, field, `${ctx} inline source`);
    } else {
      assertDomEvidence(requireSection(page, groupAttr, '', ctx), field, `${ctx} section source`);
    }
  }

  for (const item of row.availability ?? []) {
    const surfaceNode = requireSection(page, 'data-model-surface', item.surface, `${row.id} availability`);
    assert.ok(fullText(surfaceNode).includes(item.value), `${row.id} availability ${item.surface}: missing value`);
    assertDomEvidence(surfaceNode, item, `${row.id} availability ${item.surface}`);
  }
  assert.ok(!html.includes('"@type":"Offer"'), `${row.id} must not emit an unsupported price offer`);
}

function validateBuiltModelsDirectoryDom(
  indexHtml: string,
  requiredModels: ReadonlyArray<{ id: string; name: string }>,
  excludedReviewedIds: readonly string[],
) {
  const doc = parse(indexHtml) as unknown as DomNode;
  const trackedSection = findNode(doc, n => attr(n, 'aria-labelledby') === 'tracked-releases-title');
  if (trackedSection) {
    const trackedLinks = findAllNodes(trackedSection, n => n.tagName === 'a').map(n => attr(n, 'href') ?? '');
    const trackedItems = findAllNodes(trackedSection, n => n.tagName === 'li').map(n => fullText(n));
    for (const { id, name } of requiredModels) {
      assert.ok(!trackedLinks.some(href => href.endsWith(`/models/${id}/`)), `${id} leaked into Recent model releases`);
      assert.ok(!trackedItems.some(item => item.includes(name) && item.includes('Awaiting official source')), `${name} still shows Awaiting official source in Recent model releases`);
    }
  }

  const reviewedSection = requireSection(doc, 'aria-labelledby', 'reviewed-models-title', '/models/ directory');
  const reviewedItems = findAllNodes(reviewedSection, n => n.tagName === 'li');
  for (const { id, name } of requiredModels) {
    const matching = reviewedItems.filter(li =>
      Boolean(findNode(li, n => n.tagName === 'a' && (attr(n, 'href') ?? '').endsWith(`/models/${id}/`))),
    );
    assert.equal(matching.length, 1, `${id}: expected exactly one entry in Vendor field reviews`);
    const link = findNode(matching[0], n => n.tagName === 'a')!;
    assert.equal(fullText(link).trim(), name, `${id}: link text mismatch in Vendor field reviews`);
    assert.match(fullText(matching[0]).trim(), new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} - Vendor-confirmed identity$`), `${id}: status mismatch in Vendor field reviews`);
  }
  for (const extraId of excludedReviewedIds) {
    const found = reviewedItems.some(li =>
      Boolean(findNode(li, n => n.tagName === 'a' && (attr(n, 'href') ?? '').endsWith(`/models/${extraId}/`))),
    );
    assert.equal(found, false, `${extraId}: out-of-scope model must not appear in Vendor field reviews`);
  }

  const tableBody = findNode(doc, n => attr(n, 'id') === 'model-directory-body');
  if (tableBody) {
    const tableLinks = findAllNodes(tableBody, n => n.tagName === 'a').map(n => attr(n, 'href') ?? '');
    for (const { id } of requiredModels) {
      assert.ok(!tableLinks.some(href => href.endsWith(`/models/${id}/`)), `${id} leaked unreviewed row into model-directory-body`);
    }
  }
}

function isoTimestampUtcDay(isoTimestamp: string): string {
  const parsed = Date.parse(isoTimestamp);
  assert.ok(Number.isFinite(parsed), `invalid ISO timestamp ${isoTimestamp}`);
  return new Date(parsed).toISOString().slice(0, 10);
}

test('Gemini Helium leaves Maximum output unverified rather than publishing the 65,536 default allowance as a maximum', () => {
  const helium = MODEL_PAGE_REVIEWS.find(row => row.id === 'gemini-helium');
  assert.ok(helium, 'gemini-helium missing from MODEL_PAGE_REVIEWS');
  assert.equal(helium.fields.maxOutput.value, null, 'gemini-helium maxOutput must not collapse 65,536 default API allowance into Maximum output (tokens)');
  assert.equal(helium.fields.maxOutput.verification, 'unverified', 'gemini-helium maxOutput verification');
  assert.match(helium.fields.maxOutput.reason ?? '', /65,536.*default/i);
  assert.match(helium.fields.maxOutput.reason ?? '', /1,048,576/);
  assert.match(helium.fields.maxOutput.reason ?? '', /128K.*synchronous/i);
  assert.match(helium.fields.maxOutput.reason ?? '', /background long decode/i);
  assert.equal(helium.availability?.length, 2, 'gemini-helium must record separate API and model-card output regime rows');
  assert.equal(helium.availability?.[0]?.surface, 'Gemini API');
  assert.equal(helium.availability?.[0]?.sourceUrl, 'https://ai.google.dev/gemini-api/docs/models/gemini-helium');
  assert.equal(helium.availability?.[1]?.surface, 'Model card output modes');
  assert.equal(helium.availability?.[1]?.sourceUrl, 'https://deepmind.google/models/model-cards/gemini-helium/');

  const html = readFileSync(new URL('../dist/models/gemini-helium/index.html', import.meta.url), 'utf8');
  const page = parse(html) as unknown as DomNode;
  const maxOutputRow = requireSection(page, 'data-model-field', 'maxOutput', 'gemini-helium');
  assert.equal(attr(maxOutputRow, 'data-verification'), 'unverified');
  const dd = findNode(maxOutputRow, n => n.tagName === 'dd')!;
  assert.equal(directText(dd), 'Unverified');
  requireSection(page, 'data-model-surface', 'Gemini API', 'gemini-helium');
  requireSection(page, 'data-model-surface', 'Model card output modes', 'gemini-helium');
});

test('review covers the requested model IDs and five-model hub #614 scope', () => {
  assert.deepEqual(
    (december2026Reviews as ModelFieldReview[]).map(row => row.id),
    [...hub614DecemberIds],
    'December 2026 review file must contain only the five hub #614 models',
  );
  assert.deepEqual(
    MODEL_FIELD_REVIEWS.map(row => row.id).sort(),
    [...expected, ...creativeBatch.map(model => model.id)].sort(),
  );
  for (const id of hub614DecemberIds) {
    assert.ok(MODEL_PAGE_REVIEWS.some(row => row.id === id), `${id} missing from MODEL_PAGE_REVIEWS`);
    assert.ok(reviewedReleaseSources.has(id), `${id} missing from reviewedReleaseSources`);
  }
  for (const extraId of outOfScopeDecemberIds) {
    assert.equal(MODEL_PAGE_REVIEWS.some(row => row.id === extraId), false, `${extraId} must be moved out of MODEL_PAGE_REVIEWS`);
    assert.equal(reviewedReleaseSources.has(extraId), false, `${extraId} must be moved out of reviewedReleaseSources`);
  }
  assert.equal(isOfficialLabUrl('meta', 'https://dev.meta.ai/docs/muse-glimmer'), false);
  assert.equal(isOfficialLabUrl('meta', 'https://research.meta.ai/blog/muse-glimmer-1-5'), false);
});

test('every page-review field and supplement (including pageOnly) has provider-scoped vendor provenance, valid calendar dates and typed values', () => {
  const today = todayUtcIso();
  assert.ok(MODEL_PAGE_REVIEWS.some(row => row.pageOnly), 'expected pageOnly records in MODEL_PAGE_REVIEWS');
  for (const row of MODEL_PAGE_REVIEWS) {
    validateReviewRecordProvenance(row, today);
  }
});

test('December 2026 hub #614 records match verified official vendor figures, field-by-field source URLs, route scope and data/model-prices.json', () => {
  const byId = new Map(MODEL_PAGE_REVIEWS.map(row => [row.id, row]));
  const priceLedger = JSON.parse(readFileSync(new URL('../data/model-prices.json', import.meta.url), 'utf8'));

  const expectedMatrix = [
    {
      id: 'claude-opus-5.6',
      pageOnly: true,
      name: 'Claude Opus 5.6',
      providerId: 'anthropic',
      apiId: 'claude-opus-5-6',
      released: '2026-12-21',
      releaseUrl: 'https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6',
      specUrl: 'https://platform.claude.com/docs/en/models/opus-5-6/overview',
      cutoffUrl: 'https://platform.claude.com/docs/en/models/opus-5-6/overview',
      openSourceUrl: 'https://platform.claude.com/docs/en/models/opus-5-6/overview',
      priceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
      conditionsUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
      knowledgeCutoff: '2026-10',
      contextWindow: null,
      modality: 'text,vision',
      openSource: null,
      apiAvailable: true,
      status: 'active',
      category: 'llm',
      inputPrice: 4,
      outputPrice: 20,
      cachedInputPrice: 0.2,
      cacheWritePrice: 5,
      ledgerId: 'anthropic:claude-opus-5-6',
    },
    {
      id: 'claude-sonnet-5.6',
      pageOnly: true,
      name: 'Claude Sonnet 5.6',
      providerId: 'anthropic',
      apiId: 'claude-sonnet-5-6',
      released: '2026-12-21',
      releaseUrl: 'https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6',
      specUrl: 'https://platform.claude.com/docs/en/models/sonnet-5-6/overview',
      cutoffUrl: 'https://platform.claude.com/docs/en/models/sonnet-5-6/overview',
      openSourceUrl: 'https://platform.claude.com/docs/en/models/sonnet-5-6/overview',
      priceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
      conditionsUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
      knowledgeCutoff: '2026-10',
      contextWindow: null,
      modality: 'text,vision',
      openSource: null,
      apiAvailable: true,
      status: 'active',
      category: 'llm',
      inputPrice: 2,
      outputPrice: 10,
      cachedInputPrice: 0.1,
      cacheWritePrice: 2.5,
      ledgerId: 'anthropic:claude-sonnet-5-6',
    },
    {
      id: 'gemini-helium',
      pageOnly: true,
      name: 'Gemini Helium',
      providerId: 'google',
      apiId: 'gemini-helium',
      released: '2026-12-18',
      releaseUrl: 'https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-helium/',
      specUrl: 'https://ai.google.dev/gemini-api/docs/models/gemini-helium',
      cutoffUrl: 'https://deepmind.google/models/model-cards/gemini-helium/',
      openSourceUrl: 'https://ai.google.dev/gemini-api/docs/models/gemini-helium',
      priceUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
      conditionsUrl: 'https://ai.google.dev/gemini-api/docs/models/gemini-helium',
      knowledgeCutoff: '2026-03',
      contextWindow: 1048576,
      modality: 'text,vision,video,audio',
      openSource: null,
      apiAvailable: true,
      status: 'active',
      category: 'llm',
      inputPrice: 1.5,
      outputPrice: 7.5,
      cachedInputPrice: 0.075,
      cacheWritePrice: undefined,
      ledgerId: 'google:gemini-helium',
    },
    {
      id: 'mistral-5-flash',
      pageOnly: false,
      name: 'Mistral 5 Flash',
      providerId: 'mistral',
      apiId: 'mistral-5-flash',
      released: '2026-12-17',
      releaseUrl: 'https://mistral.ai/news/mistral-5/',
      specUrl: 'https://docs.mistral.ai/models/mistral-5-flash',
      cutoffUrl: undefined,
      openSourceUrl: 'https://mistral.ai/news/mistral-5/',
      priceUrl: 'https://mistral.ai/news/mistral-5/',
      conditionsUrl: 'https://mistral.ai/news/mistral-5/',
      knowledgeCutoff: undefined,
      contextWindow: null,
      modality: 'text,vision',
      openSource: true,
      apiAvailable: true,
      status: 'preview',
      category: 'llm',
      inputPrice: 0.21,
      outputPrice: 0.6,
      cachedInputPrice: 0.025,
      cacheWritePrice: undefined,
      ledgerId: null,
    },
    {
      id: 'mistral-5-nano',
      pageOnly: false,
      name: 'Mistral 5 Nano',
      providerId: 'mistral',
      apiId: 'mistral-5-nano',
      released: '2026-12-17',
      releaseUrl: 'https://mistral.ai/news/mistral-5/',
      specUrl: 'https://docs.mistral.ai/models/mistral-5-nano',
      cutoffUrl: undefined,
      openSourceUrl: 'https://mistral.ai/news/mistral-5/',
      priceUrl: 'https://mistral.ai/news/mistral-5/',
      conditionsUrl: 'https://mistral.ai/news/mistral-5/',
      knowledgeCutoff: undefined,
      contextWindow: null,
      modality: 'text,vision',
      openSource: true,
      apiAvailable: true,
      status: 'preview',
      category: 'llm',
      inputPrice: 0.105,
      outputPrice: 0.3,
      cachedInputPrice: 0.0125,
      cacheWritePrice: undefined,
      ledgerId: null,
    },
  ] as const;

  for (const spec of expectedMatrix) {
    const row = byId.get(spec.id);
    assert.ok(row, `${spec.id} missing`);
    assert.equal(Boolean(row.pageOnly), spec.pageOnly, `${spec.id} pageOnly`);
    assert.equal(row.fields.name.value, spec.name, `${spec.id} name`);
    assert.equal(row.fields.providerId.value, spec.providerId, `${spec.id} providerId`);
    assert.equal(row.fields.apiId.value, spec.apiId, `${spec.id} apiId`);
    assert.equal(row.fields.released.value, spec.released, `${spec.id} released`);
    assert.equal(row.fields.released.sourceUrl, spec.releaseUrl, `${spec.id} released sourceUrl`);
    assert.equal(reviewedReleaseSources.get(spec.id)?.date, spec.released, `${spec.id} reviewedReleaseSources date`);
    assert.equal(reviewedReleaseSources.get(spec.id)?.url, spec.releaseUrl, `${spec.id} reviewedReleaseSources url`);

    for (const specField of ['name', 'providerId', 'apiId', 'contextWindow', 'maxOutput', 'modality', 'apiAvailable', 'status', 'category'] as const) {
      assert.equal(row.fields[specField].sourceUrl, spec.specUrl, `${spec.id} ${specField} sourceUrl`);
    }
    assert.equal(row.fields.openSource.sourceUrl, spec.openSourceUrl, `${spec.id} openSource sourceUrl`);
    assert.equal(row.fields.pricingConditions.sourceUrl, spec.conditionsUrl, `${spec.id} pricingConditions sourceUrl`);
    for (const priceField of ['inputPrice', 'outputPrice', 'cachedInputPrice', 'currency', 'pricingUnit'] as const) {
      assert.equal(row.fields[priceField].sourceUrl, spec.priceUrl, `${spec.id} ${priceField} sourceUrl`);
    }

    if (spec.knowledgeCutoff !== undefined) {
      assert.equal(row.fields.knowledgeCutoff?.value, spec.knowledgeCutoff, `${spec.id} knowledgeCutoff`);
      assert.equal(row.fields.knowledgeCutoff?.sourceUrl, spec.cutoffUrl, `${spec.id} knowledgeCutoff sourceUrl`);
    }
    assert.equal(row.fields.contextWindow.value, spec.contextWindow, `${spec.id} contextWindow`);
    assert.equal(row.fields.modality.value, spec.modality, `${spec.id} modality`);
    assert.equal(row.fields.openSource.value, spec.openSource, `${spec.id} openSource`);
    assert.equal(row.fields.apiAvailable.value, spec.apiAvailable, `${spec.id} apiAvailable`);
    assert.equal(row.fields.status.value, spec.status, `${spec.id} status`);
    assert.equal(row.fields.category.value, spec.category, `${spec.id} category`);
    assert.equal(row.fields.inputPrice.value, spec.inputPrice, `${spec.id} inputPrice`);
    assert.equal(row.fields.outputPrice.value, spec.outputPrice, `${spec.id} outputPrice`);
    assert.equal(row.fields.cachedInputPrice.value, spec.cachedInputPrice, `${spec.id} cachedInputPrice`);
    if (spec.cacheWritePrice !== undefined) {
      assert.equal(row.fields.cacheWritePrice?.value, spec.cacheWritePrice, `${spec.id} cacheWritePrice`);
      assert.equal(row.fields.cacheWritePrice?.sourceUrl, spec.priceUrl, `${spec.id} cacheWritePrice sourceUrl`);
    }
    assert.equal(row.fields.currency.value, 'USD', `${spec.id} currency`);
    assert.equal(row.fields.pricingUnit.value, 'per 1M tokens', `${spec.id} pricingUnit`);

    if (spec.ledgerId) {
      const ledgerRow = priceLedger.rows.find((r: { id: string }) => r.id === spec.ledgerId);
      assert.ok(ledgerRow, `${spec.ledgerId} missing in data/model-prices.json`);
      assert.equal(ledgerRow.prices.input, spec.inputPrice, `${spec.ledgerId} ledger input`);
      assert.equal(ledgerRow.prices.cached_input, spec.cachedInputPrice, `${spec.ledgerId} ledger cached_input`);
      assert.equal(ledgerRow.prices.output, spec.outputPrice, `${spec.ledgerId} ledger output`);
      assert.equal(ledgerRow.source_url, spec.priceUrl, `${spec.ledgerId} ledger source_url`);
      assert.equal(ledgerRow.checked_at, row.fields.inputPrice.checkedAt, `${spec.ledgerId} ledger checked_at`);
    }
  }

  // Claude Opus 5.6 Fast mode deployment qualification across both review and price ledger.
  const opus = byId.get('claude-opus-5.6')!;
  assert.match(String(opus.fields.pricingConditions.value), /Google Cloud.*not yet available on the native Claude Platform/i);
  const opusLedger = priceLedger.rows.find((r: { id: string }) => r.id === 'anthropic:claude-opus-5-6');
  assert.match(opusLedger.notes, /Google Cloud/i);
});

test('catalogue omits unknown fields and never treats regional/CNY prices as global USD', () => {
  const entries = getReviewedCatalogEntries();
  for (const row of MODEL_FIELD_REVIEWS) {
    const entry = entries.find(item => item.id === row.id);
    if (row.fields.name.verification === 'unverified') {
      assert.equal(entry, undefined);
      assert.equal(VERIFIED_MODEL_CATALOG.find(item => item.id === row.id), undefined);
      continue;
    }
    assert.ok(entry);
    for (const key of ['released', 'contextWindow', 'maxOutput', 'modality', 'openSource', 'apiAvailable', 'category']) {
      if (row.fields[key]?.verification !== 'verified') assert.equal((entry as any)[key], undefined);
    }
    if (row.fields.currency?.value !== 'USD' || row.fields.pricingConditions?.value !== null) assert.equal(entry.officialPricing, undefined);
  }
  for (const pageOnlyRow of MODEL_PAGE_REVIEWS.filter(row => row.pageOnly)) {
    assert.equal(entries.find(item => item.id === pageOnlyRow.id), undefined, `${pageOnlyRow.id}: pageOnly record must not enter catalogue exports`);
  }
  assert.equal(entries.find(row => row.id === 'gemini-4-argon')?.maxOutput, 65536);
  assert.equal(entries.find(row => row.id === 'muse-wonder')?.status, 'preview');
  for (const id of ['muse-spark-1.1', 'muse-spark-1.2', 'muse-spark-1.3']) {
    assert.equal(MODEL_FIELD_REVIEWS.find(row => row.id === id)?.fields.status.verification, 'unverified');
  }
  assert.equal(entries.find(row => row.id === 'nemotron-3.5-super-vl')?.apiAvailable, undefined);
});

test('all built reviewed pages (including pageOnly) render each formatted field value, source, check date and unknown reason in its DOM element', () => {
  for (const row of MODEL_PAGE_REVIEWS) {
    const file = new URL('../dist/models/' + row.id + '/index.html', import.meta.url);
    assert.ok(existsSync(file), row.id + ' missing page');
    const html = readFileSync(file, 'utf8');
    const benchmarks = getModelBenchmarks(row.id);
    if (benchmarks.length === 0) {
      assert.ok(html.includes('No score yet.'), row.id);
    } else {
      assert.ok(html.includes('id="model-benchmarks"'), row.id);
      for (const benchmark of benchmarks) {
        assert.ok(html.includes(`datetime="${benchmark.measured_at}"`), row.id);
        assert.ok(html.includes(benchmark.source!), row.id);
      }
    }
    if (['gemini-4-argon', 'muse-spark-1.1'].includes(row.id)) {
      assert.ok(!/943,?718/.test(html), row.id + ' discovery output leaked');
    }
    validateBuiltModelPageDom(row, html);
  }
});

test('creative catalogue routes, sitemap and export share the reviewed model IDs', () => {
  const dist = new URL('../dist/', import.meta.url);
  const sitemap = readFileSync(new URL('sitemap-0.xml', dist), 'utf8');
  const { models } = JSON.parse(readFileSync(new URL('data/models-latest.json', dist), 'utf8'));
  for (const { id, alias, released } of creativeBatch) {
    const entry = VERIFIED_MODEL_CATALOG.find(model => model.id === id);
    assert.ok(entry, id);
    assert.deepEqual(entry.aliases ?? [], alias ? [alias] : [], id);
    if (alias) assert.equal(findCatalogModelByAlias(alias)?.id, id);
    const exported = models.filter((model: { id: string }) => model.id === id);
    assert.equal(exported.length, 1, id);
    assert.equal(exported[0].released ?? null, released, id);
    for (const field of ['input_price', 'output_price', 'quality_score', 'open_source']) {
      assert.equal(exported[0][field], null, id + ' ' + field);
    }
    assert.equal(getModelBenchmarks(id).length, 0, id);
    const route = `https://theairesourcehub.com/models/${id}/`;
    const page = readFileSync(new URL(`models/${id}/index.html`, dist), 'utf8');
    assert.ok(page.includes(`rel="canonical" href="${route}"`), id);
    assert.equal(sitemap.split(`<loc>${route}</loc>`).length - 1, 1, id);
  }
  for (const id of ['kling-4.5-preview', 'seedance-2', 'seedance-2.0']) {
    assert.ok(!sitemap.includes(`/models/${id}/`), id);
  }
});

test('recent model activity describes the release recorded by the provider', () => {
  const recentById = new Map(getRecentModels(8).map(model => [`model-${model.id}`, model]));
  const activities = getLatestActivities(100).filter(entry => recentById.has(entry.id));
  assert.ok(activities.length > 0);
  for (const entry of activities) {
    const model = recentById.get(entry.id)!;
    assert.equal(entry.title, `${model.name} released`);
    assert.equal(entry.date.slice(0, 10), model.released?.slice(0, 10));
    assert.equal(entry.href, `/models/${model.id}/`);
    assert.doesNotMatch(entry.detail, /ranking|comparison/);
  }
});

test('post-sync discovery values never enter legacy category or head-to-head comparisons', () => {
  const cached = getModels();
  const unaffected = cached.find(model => !MODEL_FIELD_REVIEWS.some(row => row.id === model.id) && model.status === 'active' && model.input_price != null && model.output_price != null && !model.notes?.includes('awaiting official verification'))!;
  assert.ok(unaffected, 'test needs an unaffected active model');
  const synced = MODEL_FIELD_REVIEWS.map(review => {
    const previous = cached.find(model => model.id === review.id)!;
    assert.ok(previous, review.id);
    // Simulate sync promoting identity while retaining contaminated discovery specs.
    return { ...previous, status: 'active', notes: null, category: String(review.fields.category.value ?? previous.category), input_price: 1.5, output_price: 9, context_window: 123456, max_output: 32768 };
  });
  const input = [...synced, unaffected];
  for (const category of new Set(input.map(model => model.category))) {
    for (const select of [getModelsByCategory, getPublicModelsByCategory]) {
      const result = select(category, input);
      assert.ok(!result.some(model => MODEL_FIELD_REVIEWS.some(row => row.id === model.id)), category);
      if (category === unaffected.category) assert.ok(result.some(model => model.id === unaffected.id));
    }
  }
});

// CI runs test:model-fields after building the site in validate.yml.
test('built reviewed model pages (including pageOnly) and index have no corrupted punctuation', () => {
  const pages = ['index', ...MODEL_PAGE_REVIEWS.map(row => row.id)];
  for (const id of pages) {
    const path = id === 'index' ? '../dist/models/index.html' : '../dist/models/' + id + '/index.html';
    const file = new URL(path, import.meta.url);
    assert.ok(existsSync(file), id + ' missing page; run npm run build first');
    const text = readFileSync(file, 'utf8')
      .replace(/<!--[^]*?-->/g, '')
      .replace(/<(script|style)\b[^>]*>[^]*?<\/\1>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, code) =>
        String.fromCodePoint(code.toLowerCase().startsWith('x') ? parseInt(code.slice(1), 16) : Number(code)))
      .replace(/&quest;/g, '?')
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ');
    for (const pattern of [/ \? /, /\w\?s\b/, /\d\?\d/]) {
      assert.doesNotMatch(text, pattern, id + ' contains corrupted punctuation');
    }
  }
});

test('December 2026 verified releases render section-scoped DOM entries on /models/ and omit Awaiting official source', () => {
  const indexHtml = readFileSync(new URL('../dist/models/index.html', import.meta.url), 'utf8');
  const requiredModels = [
    { id: 'claude-opus-5.6', name: 'Claude Opus 5.6' },
    { id: 'claude-sonnet-5.6', name: 'Claude Sonnet 5.6' },
    { id: 'gemini-helium', name: 'Gemini Helium' },
    { id: 'mistral-5-flash', name: 'Mistral 5 Flash' },
    { id: 'mistral-5-nano', name: 'Mistral 5 Nano' },
  ];
  validateBuiltModelsDirectoryDom(indexHtml, requiredModels, outOfScopeDecemberIds);

  for (const { id } of requiredModels) {
    const pageHtml = readFileSync(new URL(`../dist/models/${id}/index.html`, import.meta.url), 'utf8');
    assert.ok(!pageHtml.includes('Awaiting official source'), id + ' still says Awaiting official source');
    assert.ok(pageHtml.includes('Vendor-confirmed model.'), id + ' missing vendor confirmation');
    assert.ok(!pageHtml.includes('"@type":"Offer"'), id + ' must not emit unscoped Offer JSON-LD');
  }
});

test('data/model-prices.json and built /model-prices/ render a snapshot timestamp not older than any checked_at row', () => {
  const pricesHtml = readFileSync(new URL('../dist/model-prices/index.html', import.meta.url), 'utf8');
  const priceLedger = JSON.parse(readFileSync(new URL('../data/model-prices.json', import.meta.url), 'utf8'));
  const maxCheckedAt = priceLedger.rows.reduce((acc: string, row: { checked_at: string }) => (row.checked_at > acc ? row.checked_at : acc), '');
  const ledgerUtcDay = isoTimestampUtcDay(priceLedger.generated_at);
  assert.ok(ledgerUtcDay >= maxCheckedAt, `model-prices.json generated_at ${priceLedger.generated_at} (UTC ${ledgerUtcDay}) precedes max checked_at ${maxCheckedAt}`);
  assert.ok(ledgerUtcDay <= todayUtcIso(), `model-prices.json generated_at ${priceLedger.generated_at} is in the future`);

  const pricesDoc = parse(pricesHtml) as unknown as DomNode;
  const coverageSection = requireSection(pricesDoc, 'aria-labelledby', 'price-coverage-title', '/model-prices/');
  const snapshotTime = findNode(coverageSection, n => n.tagName === 'time');
  assert.ok(snapshotTime, '/model-prices/ missing snapshot <time>');
  const snapshotAttr = attr(snapshotTime, 'datetime') ?? '';
  assert.equal(snapshotAttr, priceLedger.generated_at, '/model-prices/ snapshot datetime must match model-prices.json generated_at');
  assert.ok(isoTimestampUtcDay(snapshotAttr) >= maxCheckedAt, `/model-prices/ snapshot ${snapshotAttr} precedes latest checked_at ${maxCheckedAt}`);
});

test('provenance and DOM validators reject pageOnly source tampering, cross-provider hosts, invalid calendar dates, wrong rendered prices and directory leaks', () => {
  const today = '2026-12-25';
  const opus = structuredClone(MODEL_PAGE_REVIEWS.find(row => row.id === 'claude-opus-5.6')!);
  assert.equal(opus.pageOnly, true);

  // F03: pageOnly record with non-vendor URL must fail.
  const badHostOpus = structuredClone(opus);
  badHostOpus.fields.inputPrice.sourceUrl = 'https://example.com/unrelated-pricing';
  assert.throws(() => validateReviewRecordProvenance(badHostOpus, today), /unapproved host example\.com/);

  // F04: cross-provider vendor URL (OpenAI host on Anthropic model) must fail.
  const crossProviderOpus = structuredClone(opus);
  crossProviderOpus.fields.inputPrice.sourceUrl = 'https://developers.openai.com/api/docs/pricing';
  assert.throws(() => validateReviewRecordProvenance(crossProviderOpus, today), /unapproved host developers\.openai\.com for provider anthropic/);

  // F04: impossible calendar day matching /^\d{4}-\d{2}-\d{2}$/ must fail.
  const feb31Opus = structuredClone(opus);
  feb31Opus.fields.inputPrice.checkedAt = '2026-02-31';
  assert.throws(() => validateReviewRecordProvenance(feb31Opus, today), /invalid calendar date 2026-02-31/);

  // F04: empty verified string must fail.
  const emptyStringOpus = structuredClone(opus);
  emptyStringOpus.fields.apiId.value = '   ';
  assert.throws(() => validateReviewRecordProvenance(emptyStringOpus, today), /must be a non-empty string/);

  // F04: wrong rendered price or swapped inline field source inside built HTML must fail.
  const flash = structuredClone(MODEL_PAGE_REVIEWS.find(row => row.id === 'mistral-5-flash')!);
  const flashHtml = readFileSync(new URL('../dist/models/mistral-5-flash/index.html', import.meta.url), 'utf8');
  assert.throws(
    () => validateBuiltModelPageDom(flash, flashHtml.replace('$0.21 per 1M tokens', '$0.084 per 1M tokens')),
    /primary rendered value mismatch/,
  );
  const swappedSourceFlash = structuredClone(flash);
  swappedSourceFlash.fields.released.sourceUrl = 'https://docs.mistral.ai/models/pricing';
  assert.throws(
    () => validateBuiltModelPageDom(swappedSourceFlash, flashHtml),
    /inline source: missing <a href="https:\/\/docs\.mistral\.ai\/models\/pricing">/,
  );

  // F05: directory leak in Recent model releases with altered markup/whitespace must fail.
  const indexHtml = readFileSync(new URL('../dist/models/index.html', import.meta.url), 'utf8');
  const leakedIndex = indexHtml.replace(
    '<h2 id="tracked-releases-title">Recent model releases</h2>',
    '<h2 id="tracked-releases-title">Recent model releases</h2><ul><li><a href="/models/claude-sonnet-5.6/">Claude Sonnet 5.6</a> <em>Awaiting official source</em></li></ul>',
  );
  assert.throws(
    () => validateBuiltModelsDirectoryDom(leakedIndex, [{ id: 'claude-sonnet-5.6', name: 'Claude Sonnet 5.6' }], []),
    /leaked into Recent model releases/,
  );
});
