import { getModelBenchmarks, getModels, getModelsByCategory, getProviderById, getPublicModelsByCategory, getRecentModels } from '../src/db/pg-cache';
import { getLatestActivities } from '../src/data/hub-dashboard';
import { modelReleaseDesk } from '../src/data/model-release-desk.generated';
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
const outOfScopeDecemberModels = [
  { id: 'gpt-6.2-cyber', name: 'GPT-6.2 Cyber' },
  { id: 'muse-glimmer-1.5', name: 'Muse Glimmer 1.5' },
] as const;
const outOfScopeDecemberIds = outOfScopeDecemberModels.map(model => model.id);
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
const DIRECTORY_CATEGORIES = ['llm', 'image', 'video', 'voice', 'speech', 'sound'] as const;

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
  parentNode?: DomNode;
};

const attr = (node: DomNode, name: string) => node.attrs?.find(entry => entry.name === name)?.value;
const hasAttr = (node: DomNode, name: string) => Boolean(node.attrs?.some(entry => entry.name === name));
const fullText = (node: DomNode): string => node.value ?? (node.childNodes ?? []).map(fullText).join('').replace(/\s+/g, ' ');
const spacedText = (node: DomNode): string => node.value ?? (node.childNodes ?? []).map(spacedText).join(' ').replace(/\s+/g, ' ').trim();
const normalizedText = (node: DomNode): string => fullText(node).replace(/\s+/g, ' ').trim();
const elementChildren = (node: DomNode): DomNode[] => (node.childNodes ?? []).filter(child => Boolean(child.tagName));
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

function containsNode(root: DomNode, target: DomNode): boolean {
  return Boolean(findNode(root, current => current === target));
}

function requireSection(node: DomNode, key: string, value = '', context = ''): DomNode {
  const matches = findAllNodes(node, current => attr(current, key) === value);
  assert.equal(matches.length, 1, `${context ? context + ': ' : ''}expected exactly one [${key}="${value}"], found ${matches.length}`);
  return matches[0];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsEntityToken(haystack: string, token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed) return false;
  const pattern = escapeRegExp(trimmed).replace(/\s+/g, '\\s+');
  return new RegExp(`(?<![a-z0-9.-])${pattern}(?![a-z0-9.-])`, 'i').test(haystack);
}

function expectedFieldLabel(row: ModelFieldReview, key: string): string {
  const labels: Record<string, string> = {
    name: 'Model name',
    providerId: 'Provider',
    apiId: 'API model ID',
    released: 'Release date',
    knowledgeCutoff: 'Knowledge cutoff',
    contextWindow: row.pageOnly ? 'API context window (tokens)' : 'Context window (tokens)',
    maxInput: 'Maximum input (tokens)',
    maxOutput: 'Maximum output (tokens)',
    modality: 'Modalities',
    openSource: 'Open weights',
    apiAvailable: 'API available',
    status: 'Vendor lifecycle status',
    category: 'Category',
    inputPrice: 'Input',
    outputPrice: 'Output',
    cachedInputPrice: 'Cached input',
    cacheWritePrice: 'Cache write',
    currency: 'Published currency',
    pricingUnit: 'Price unit',
    pricingConditions: 'Pricing and deployment scope',
  };
  return labels[key] ?? key;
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

function assertUniqueDomEvidence(
  container: DomNode,
  evidence: { sourceUrl: string; checkedAt: string },
  expectedLinkText: string,
  expectedContainerText: string,
  context: string,
) {
  const directChildren = elementChildren(container);
  assert.deepEqual(
    directChildren.map(child => child.tagName),
    ['a', 'time'],
    `${context}: evidence container must hold exactly [<a>, <time>]`,
  );
  const [linkEl, timeEl] = directChildren;
  assert.equal(elementChildren(linkEl).length, 0, `${context}: nested elements inside <a> are forbidden`);
  assert.equal(elementChildren(timeEl).length, 0, `${context}: nested elements inside <time> are forbidden`);

  const links = findAllNodes(container, n => n.tagName === 'a');
  assert.equal(links.length, 1, `${context}: expected exactly one <a> link, found ${links.length}`);
  assert.equal(attr(linkEl, 'href'), evidence.sourceUrl, `${context}: <a href> mismatch`);
  assert.equal(normalizedText(linkEl), expectedLinkText, `${context}: <a> visible label mismatch`);

  const times = findAllNodes(container, n => n.tagName === 'time');
  assert.equal(times.length, 1, `${context}: expected exactly one <time> element, found ${times.length}`);
  assert.equal(attr(timeEl, 'datetime'), evidence.checkedAt, `${context}: <time datetime> mismatch`);
  assert.equal(normalizedText(timeEl), evidence.checkedAt, `${context}: <time> text mismatch`);

  assert.equal(normalizedText(container), expectedContainerText, `${context}: evidence container text mismatch`);
}

function validateBuiltModelPageDom(row: ModelFieldReview, html: string) {
  const page = parse(html) as unknown as DomNode;
  const specSource = row.fields.name;
  const pricingEntries = Object.entries(row.fields).filter(([key]) => PRICING_FIELDS.has(key));
  const priceSource = pricingEntries.find(([key]) => key === 'inputPrice')?.[1] ?? pricingEntries[0]?.[1];

  const h1Nodes = findAllNodes(page, n => n.tagName === 'h1');
  assert.equal(h1Nodes.length, 1, `${row.id}: expected exactly one <h1>`);
  assert.equal(elementChildren(h1Nodes[0]).length, 0, `${row.id}: nested elements inside <h1> are forbidden`);
  if (row.fields.name.verification === 'verified') {
    assert.equal(normalizedText(h1Nodes[0]), String(row.fields.name.value), `${row.id}: <h1> title mismatch`);
  }

  // Enclosing Specifications section and unique bound group evidence [data-spec-source].
  const specSection = requireSection(page, 'aria-labelledby', 'model-specifications', `${row.id} Specifications section`);
  assert.equal(directText(specSection), '', `${row.id}: unexpected direct text inside Specifications section`);
  const specHeading = requireSection(specSection, 'id', 'model-specifications', `${row.id} Specifications heading`);
  assert.equal(elementChildren(specHeading).length, 0, `${row.id}: nested elements inside Specifications <h2> are forbidden`);
  assert.equal(normalizedText(specHeading), 'Specifications', `${row.id}: Specifications heading mismatch`);
  const specEntries = Object.entries(row.fields).filter(([key]) => !PRICING_FIELDS.has(key));
  const ratePricingEntries = pricingEntries.filter(([key]) => RATE_FIELDS.has(key));
  const metaPricingEntries = pricingEntries.filter(([key]) => !RATE_FIELDS.has(key));

  assert.deepEqual(
    elementChildren(specSection).map(child => child.tagName),
    ['h2', 'dl', 'p'],
    `${row.id}: Specifications section must contain only [<h2>, <dl>, <p data-spec-source>]`,
  );
  const specDls = elementChildren(specSection).filter(child => child.tagName === 'dl');
  assert.equal(specDls.length, 1, `${row.id}: expected exactly one <dl> inside Specifications section`);
  const specDl = specDls[0];
  assert.equal(directText(specDl), '', `${row.id}: unexpected direct text inside Specifications <dl>`);
  assert.deepEqual(
    elementChildren(specDl).map(child => attr(child, 'data-model-field')),
    specEntries.map(([key]) => key),
    `${row.id}: Specifications <dl> rows must match review specification fields 1-for-1 in order without untagged rows`,
  );

  const allSpecSources = findAllNodes(page, n => hasAttr(n, 'data-spec-source'));
  assert.equal(allSpecSources.length, 1, `${row.id}: expected exactly one [data-spec-source] on page`);
  assert.ok(
    elementChildren(specSection).includes(allSpecSources[0]),
    `${row.id}: [data-spec-source] must be a direct child of <section aria-labelledby="model-specifications">`,
  );
  assertUniqueDomEvidence(
    allSpecSources[0],
    specSource,
    'Vendor source for specifications unless cited individually',
    `Vendor source for specifications unless cited individually (checked ${specSource.checkedAt})`,
    `${row.id} [data-spec-source]`,
  );

  // Enclosing Pricing section, full table-section accounting (no <tfoot>/<caption>/extra rows), and unique bound [data-pricing-source].
  let pricingSection: DomNode | undefined;
  let pricingTbody: DomNode | undefined;
  let pricingDl: DomNode | undefined;
  if (priceSource) {
    pricingSection = requireSection(page, 'aria-labelledby', 'model-pricing', `${row.id} Pricing section`);
    assert.equal(directText(pricingSection), '', `${row.id}: unexpected direct text inside Pricing section`);
    const pricingHeading = requireSection(pricingSection, 'id', 'model-pricing', `${row.id} Pricing heading`);
    assert.equal(elementChildren(pricingHeading).length, 0, `${row.id}: nested elements inside Pricing <h2> are forbidden`);
    assert.equal(normalizedText(pricingHeading), 'Pricing', `${row.id}: Pricing heading mismatch`);

    const pricingTables = elementChildren(pricingSection).filter(child => child.tagName === 'table');
    assert.equal(pricingTables.length, 1, `${row.id}: expected exactly one <table> inside Pricing section`);
    const pricingTable = pricingTables[0];
    assert.equal(directText(pricingTable), '', `${row.id}: unexpected direct text inside Pricing <table>`);
    assert.deepEqual(
      elementChildren(pricingTable).map(child => child.tagName),
      ['thead', 'tbody'],
      `${row.id}: Pricing <table> must contain only [<thead>, <tbody>] without <tfoot>, <caption>, or extra sections`,
    );

    const [pricingThead, pricingTbodyEl] = elementChildren(pricingTable);
    assert.equal(directText(pricingThead), '', `${row.id}: unexpected direct text inside Pricing <thead>`);
    const theadRows = elementChildren(pricingThead);
    assert.equal(theadRows.length, 1, `${row.id}: Pricing <thead> must contain exactly one <tr>`);
    assert.equal(theadRows[0].tagName, 'tr', `${row.id}: Pricing <thead> child must be a <tr>`);
    assert.equal(directText(theadRows[0]), '', `${row.id}: unexpected direct text inside Pricing <thead> <tr>`);
    const theadCells = elementChildren(theadRows[0]);
    assert.deepEqual(theadCells.map(c => c.tagName), ['th', 'th'], `${row.id}: Pricing <thead> row must contain only [<th>, <th>]`);
    assert.deepEqual(theadCells.map(c => attr(c, 'scope')), ['col', 'col'], `${row.id}: Pricing <thead> headers must carry scope="col"`);
    assert.ok(theadCells.every(c => elementChildren(c).length === 0), `${row.id}: nested elements inside Pricing <thead> <th> are forbidden`);
    assert.deepEqual(theadCells.map(normalizedText), ['Charge', 'Published rate'], `${row.id}: Pricing table header mismatch`);

    assert.deepEqual(
      elementChildren(pricingSection).map(child => child.tagName),
      row.pricingEffective ? ['h2', 'table', 'dl', 'p', 'p'] : ['h2', 'table', 'dl', 'p'],
      `${row.id}: Pricing section must contain only expected structural children without stray elements`,
    );

    pricingTbody = pricingTbodyEl;
    assert.equal(directText(pricingTbody), '', `${row.id}: unexpected direct text inside Pricing <tbody>`);
    assert.ok(elementChildren(pricingTbody).every(child => child.tagName === 'tr'), `${row.id}: Pricing <tbody> must contain only <tr> rows`);
    assert.deepEqual(
      elementChildren(pricingTbody).map(child => attr(child, 'data-model-field')),
      ratePricingEntries.map(([key]) => key),
      `${row.id}: Pricing <tbody> rows must match review rate fields 1-for-1 in order without untagged rows`,
    );
    assert.equal(
      findAllNodes(pricingTable, n => n.tagName === 'tr').length,
      1 + ratePricingEntries.length,
      `${row.id}: unaccounted <tr> row inside Pricing <table>`,
    );

    const dls = elementChildren(pricingSection).filter(child => child.tagName === 'dl');
    assert.equal(dls.length, 1, `${row.id}: expected exactly one <dl> inside Pricing section`);
    pricingDl = dls[0];
    assert.equal(directText(pricingDl), '', `${row.id}: unexpected direct text inside Pricing <dl>`);
    assert.deepEqual(
      elementChildren(pricingDl).map(child => attr(child, 'data-model-field')),
      metaPricingEntries.map(([key]) => key),
      `${row.id}: Pricing <dl> rows must match review pricing metadata fields 1-for-1 in order without untagged rows`,
    );

    const allPricingSources = findAllNodes(page, n => hasAttr(n, 'data-pricing-source'));
    assert.equal(allPricingSources.length, 1, `${row.id}: expected exactly one [data-pricing-source] on page`);
    assert.ok(
      elementChildren(pricingSection).includes(allPricingSources[0]),
      `${row.id}: [data-pricing-source] must be a direct child of <section aria-labelledby="model-pricing">`,
    );
    assertUniqueDomEvidence(
      allPricingSources[0],
      priceSource,
      'Vendor source for pricing unless cited individually',
      `Vendor source for pricing unless cited individually (checked ${priceSource.checkedAt})`,
      `${row.id} [data-pricing-source]`,
    );
  } else {
    assert.equal(
      findAllNodes(page, n => attr(n, 'aria-labelledby') === 'model-pricing').length,
      0,
      `${row.id}: unexpected Pricing section when model has no pricing fields`,
    );
    assert.equal(
      findAllNodes(page, n => hasAttr(n, 'data-pricing-source')).length,
      0,
      `${row.id}: unexpected [data-pricing-source] when model has no pricing fields`,
    );
  }

  const allFieldNodes = findAllNodes(page, n => hasAttr(n, 'data-model-field'));
  assert.deepEqual(
    allFieldNodes.map(n => attr(n, 'data-model-field')).sort(),
    Object.keys(row.fields).sort(),
    `${row.id}: rendered [data-model-field] elements must match review fields 1-for-1 without duplicates`,
  );

  for (const [key, field] of Object.entries(row.fields)) {
    const ctx = `${row.id} DOM [${key}]`;
    const matchingEntries = allFieldNodes.filter(n => attr(n, 'data-model-field') === key);
    assert.equal(matchingEntries.length, 1, `${ctx}: expected exactly one [data-model-field="${key}"]`);
    const entry = matchingEntries[0];
    assert.equal(attr(entry, 'data-verification'), field.verification, `${ctx}: data-verification mismatch`);
    assert.equal(directText(entry), '', `${ctx}: unexpected direct text on field row`);

    const entryCells = elementChildren(entry);
    assert.equal(entryCells.length, 2, `${ctx}: expected exactly label and value elements`);
    const [labelCell, valueCell] = entryCells;

    const isPricing = PRICING_FIELDS.has(key);
    const isRate = RATE_FIELDS.has(key);
    if (!isPricing) {
      assert.ok(elementChildren(specDl).includes(entry), `${ctx}: specification row must reside inside Specifications <dl>`);
      assert.equal(entry.tagName, 'div', `${ctx}: specification row must be a <div>`);
      assert.equal(labelCell.tagName, 'dt', `${ctx}: specification label must be a <dt>`);
      assert.equal(valueCell.tagName, 'dd', `${ctx}: specification value must be a <dd>`);
    } else if (isRate) {
      assert.ok(pricingTbody && elementChildren(pricingTbody).includes(entry), `${ctx}: rate row must reside inside Pricing <tbody>`);
      assert.equal(entry.tagName, 'tr', `${ctx}: rate row must be a <tr>`);
      assert.equal(labelCell.tagName, 'th', `${ctx}: rate label must be a <th>`);
      assert.equal(attr(labelCell, 'scope'), 'row', `${ctx}: rate <th> must carry scope="row"`);
      assert.equal(valueCell.tagName, 'td', `${ctx}: rate value must be a <td>`);
    } else {
      assert.ok(pricingDl && elementChildren(pricingDl).includes(entry), `${ctx}: pricing metadata row must reside inside Pricing <dl>`);
      assert.equal(entry.tagName, 'div', `${ctx}: pricing metadata row must be a <div>`);
      assert.equal(labelCell.tagName, 'dt', `${ctx}: pricing metadata label must be a <dt>`);
      assert.equal(valueCell.tagName, 'dd', `${ctx}: pricing metadata value must be a <dd>`);
    }

    assert.equal(elementChildren(labelCell).length, 0, `${ctx}: nested elements inside label are forbidden`);
    assert.equal(normalizedText(labelCell), expectedFieldLabel(row, key), `${ctx}: visible label mismatch`);
    assert.equal(directText(valueCell), '', `${ctx}: unexpected direct text outside [data-model-value] in value cell`);

    const groupSource = isPricing ? priceSource! : specSource;
    const hasSnapshotStatus = key === 'apiId' && Boolean(row.snapshotStatus);
    const hasReason = Boolean(field.reason);
    const hasInlineSource = !matchesGroupSource(field, groupSource);

    const expectedChildRoles: Array<'data-model-value' | 'data-model-snapshot-status' | 'data-model-reason' | 'data-model-inline-source'> = [
      'data-model-value',
      ...(hasSnapshotStatus ? ['data-model-snapshot-status' as const] : []),
      ...(hasReason ? ['data-model-reason' as const] : []),
      ...(hasInlineSource ? ['data-model-inline-source' as const] : []),
    ];
    const valueChildren = elementChildren(valueCell);
    for (const child of valueChildren) {
      const matchedRoles = (['data-model-value', 'data-model-snapshot-status', 'data-model-reason', 'data-model-inline-source'] as const)
        .filter(role => hasAttr(child, role));
      assert.equal(
        matchedRoles.length,
        1,
        `${ctx}: unexpected child element <${child.tagName}> (${normalizedText(child)}) inside value cell`,
      );
    }
    assert.deepEqual(
      valueChildren.map(child =>
        (['data-model-value', 'data-model-snapshot-status', 'data-model-reason', 'data-model-inline-source'] as const)
          .find(role => hasAttr(child, role)),
      ),
      expectedChildRoles,
      `${ctx}: child container sequence mismatch inside value cell`,
    );

    const primaryValueEl = valueChildren[0];
    assert.equal(primaryValueEl.tagName, 'span', `${ctx}: [data-model-value] must be a <span>`);
    assert.equal(
      elementChildren(primaryValueEl).length,
      0,
      `${ctx}: nested element inside [data-model-value] is forbidden`,
    );
    assert.equal(
      normalizedText(primaryValueEl),
      expectedFieldDisplay(row, key, field.value),
      `${ctx}: primary rendered value mismatch`,
    );

    let cursor = 1;
    if (hasSnapshotStatus) {
      const snapshotEl = valueChildren[cursor++];
      assert.equal(elementChildren(snapshotEl).length, 0, `${ctx}: nested element inside [data-model-snapshot-status] is forbidden`);
      assert.equal(normalizedText(snapshotEl), `Snapshot guarantee: ${row.snapshotStatus}`, `${ctx}: snapshot status mismatch`);
    }
    if (hasReason) {
      const reasonEl = valueChildren[cursor++];
      assert.equal(elementChildren(reasonEl).length, 0, `${ctx}: nested element inside [data-model-reason] is forbidden`);
      assert.equal(normalizedText(reasonEl), field.reason!.replace(/\s+/g, ' ').trim(), `${ctx}: rendered reason mismatch`);
    }
    if (hasInlineSource) {
      const inlineSourceEl = valueChildren[cursor++];
      assertUniqueDomEvidence(
        inlineSourceEl,
        field,
        'Vendor page',
        `Vendor page (checked ${field.checkedAt})`,
        `${ctx} inline source`,
      );
    } else {
      assert.equal(findAllNodes(entry, n => n.tagName === 'a').length, 0, `${ctx}: unexpected inline <a> when inheriting section evidence`);
      assert.equal(findAllNodes(entry, n => n.tagName === 'time').length, 0, `${ctx}: unexpected inline <time> when inheriting section evidence`);
      assert.ok(
        containsNode(isPricing ? pricingSection! : specSection, entry),
        `${ctx}: field row must reside inside its group evidence section`,
      );
    }
  }

  // Pricing effective notice binding.
  const pricingEffectiveNodes = findAllNodes(page, n => hasAttr(n, 'data-pricing-effective'));
  if (row.pricingEffective) {
    assert.equal(pricingEffectiveNodes.length, 1, `${row.id}: expected exactly one [data-pricing-effective]`);
    assert.ok(pricingSection && elementChildren(pricingSection).includes(pricingEffectiveNodes[0]), `${row.id}: [data-pricing-effective] must reside inside Pricing section`);
    const peChildren = elementChildren(pricingEffectiveNodes[0]);
    assert.deepEqual(peChildren.map(c => c.tagName), ['time', 'a'], `${row.id} [data-pricing-effective]: expected [<time>, <a>]`);
    assert.equal(elementChildren(peChildren[0]).length, 0, `${row.id} [data-pricing-effective]: nested elements inside <time> are forbidden`);
    assert.equal(elementChildren(peChildren[1]).length, 0, `${row.id} [data-pricing-effective]: nested elements inside <a> are forbidden`);
    assert.equal(findAllNodes(pricingEffectiveNodes[0], n => n.tagName === 'a').length, 1, `${row.id} [data-pricing-effective]: expected exactly one <a>`);
    assert.equal(findAllNodes(pricingEffectiveNodes[0], n => n.tagName === 'time').length, 1, `${row.id} [data-pricing-effective]: expected exactly one <time>`);
    assert.equal(attr(peChildren[0], 'datetime'), row.pricingEffective.date, `${row.id} [data-pricing-effective]: <time datetime> mismatch`);
    assert.equal(normalizedText(peChildren[0]), row.pricingEffective.date, `${row.id} [data-pricing-effective]: <time> text mismatch`);
    assert.equal(attr(peChildren[1], 'href'), row.pricingEffective.sourceUrl, `${row.id} [data-pricing-effective]: <a href> mismatch`);
  } else {
    assert.equal(pricingEffectiveNodes.length, 0, `${row.id}: unexpected [data-pricing-effective]`);
  }

  // Availability section, surface labels, exact values, qualifiers, and leaf-pure unique evidence binding.
  const availabilitySections = findAllNodes(page, n => attr(n, 'aria-labelledby') === 'model-availability');
  const allSurfaceNodes = findAllNodes(page, n => hasAttr(n, 'data-model-surface'));
  if (row.availability && row.availability.length > 0) {
    assert.equal(availabilitySections.length, 1, `${row.id}: expected exactly one Availability section`);
    const availabilitySection = availabilitySections[0];
    assert.equal(directText(availabilitySection), '', `${row.id}: unexpected direct text inside Availability section`);
    const availabilityHeading = requireSection(availabilitySection, 'id', 'model-availability', `${row.id} Availability heading`);
    assert.equal(elementChildren(availabilityHeading).length, 0, `${row.id}: nested elements inside Availability <h2> are forbidden`);
    assert.equal(normalizedText(availabilityHeading), 'Availability', `${row.id}: Availability heading mismatch`);
    assert.deepEqual(
      elementChildren(availabilitySection).map(child => child.tagName),
      ['h2', 'dl'],
      `${row.id}: Availability section must contain only [<h2>, <dl>]`,
    );
    const availDls = elementChildren(availabilitySection).filter(child => child.tagName === 'dl');
    assert.equal(availDls.length, 1, `${row.id}: expected exactly one <dl> in Availability section`);
    assert.equal(directText(availDls[0]), '', `${row.id}: unexpected direct text inside Availability <dl>`);
    const sectionSurfaceNodes = elementChildren(availDls[0]);
    assert.equal(allSurfaceNodes.length, row.availability.length, `${row.id}: [data-model-surface] count mismatch`);
    assert.deepEqual(sectionSurfaceNodes, allSurfaceNodes, `${row.id}: all [data-model-surface] entries must be direct children of Availability <dl>`);

    for (const [idx, item] of row.availability.entries()) {
      const surfaceCtx = `${row.id} availability[${idx}] (${item.surface})`;
      const surfaceNode = sectionSurfaceNodes[idx];
      assert.equal(surfaceNode.tagName, 'div', `${surfaceCtx}: surface row must be <div>`);
      assert.equal(directText(surfaceNode), '', `${surfaceCtx}: unexpected direct text on surface row`);
      assert.equal(attr(surfaceNode, 'data-model-surface'), item.surface, `${surfaceCtx}: data-model-surface mismatch`);
      const surfaceCells = elementChildren(surfaceNode);
      assert.equal(surfaceCells.length, 2, `${surfaceCtx}: expected [<dt>, <dd>]`);
      const [surfaceDt, surfaceDd] = surfaceCells;
      assert.equal(surfaceDt.tagName, 'dt', `${surfaceCtx}: label must be <dt>`);
      assert.equal(elementChildren(surfaceDt).length, 0, `${surfaceCtx}: nested elements in <dt> forbidden`);
      assert.equal(normalizedText(surfaceDt), item.surface, `${surfaceCtx}: visible surface label mismatch`);
      assert.equal(surfaceDd.tagName, 'dd', `${surfaceCtx}: value container must be <dd>`);

      const qualifiers = item.qualifiers ?? [];
      const ddChildren = elementChildren(surfaceDd);
      assert.deepEqual(
        ddChildren.map(c => c.tagName),
        qualifiers.length > 0 ? ['a', 'time', 'ul'] : ['a', 'time'],
        `${surfaceCtx}: unexpected child elements inside <dd>`,
      );
      const [headlineLink, headlineTime, qualifierList] = ddChildren;
      assert.equal(elementChildren(headlineLink).length, 0, `${surfaceCtx}: nested elements inside headline <a> are forbidden`);
      assert.equal(elementChildren(headlineTime).length, 0, `${surfaceCtx}: nested elements inside headline <time> are forbidden`);
      assert.equal(attr(headlineLink, 'href'), item.sourceUrl, `${surfaceCtx}: <a href> mismatch`);
      assert.equal(normalizedText(headlineLink), 'Source', `${surfaceCtx}: <a> label mismatch`);
      assert.equal(attr(headlineTime, 'datetime'), item.checkedAt, `${surfaceCtx}: <time datetime> mismatch`);
      assert.equal(normalizedText(headlineTime), item.checkedAt, `${surfaceCtx}: <time> text mismatch`);
      assert.equal(
        findAllNodes(surfaceDd, n => n.tagName === 'a').length,
        1 + qualifiers.length,
        `${surfaceCtx}: unexpected descendant <a> link count inside <dd>`,
      );
      assert.equal(
        findAllNodes(surfaceDd, n => n.tagName === 'time').length,
        1 + qualifiers.length,
        `${surfaceCtx}: unexpected descendant <time> count inside <dd>`,
      );

      const headlineDdText = normalizedText({
        childNodes: (surfaceDd.childNodes ?? []).filter(child => child.tagName !== 'ul'),
      });
      assert.equal(
        headlineDdText,
        `${item.value.replace(/\s+/g, ' ').trim()} Source (checked ${item.checkedAt})`,
        `${surfaceCtx}: rendered availability text mismatch`,
      );

      if (qualifiers.length > 0) {
        assert.equal(directText(qualifierList), '', `${surfaceCtx}: unexpected direct text inside qualifier <ul>`);
        const qualifierLis = elementChildren(qualifierList);
        assert.equal(qualifierLis.length, qualifiers.length, `${surfaceCtx}: qualifier count mismatch`);
        assert.ok(qualifierLis.every(li => li.tagName === 'li'), `${surfaceCtx}: qualifier <ul> must contain only <li> children`);
        for (const [qIdx, q] of qualifiers.entries()) {
          const li = qualifierLis[qIdx];
          assert.ok(hasAttr(li, 'data-surface-qualifier'), `${surfaceCtx} qualifier[${qIdx}]: missing [data-surface-qualifier]`);
          assertUniqueDomEvidence(
            li,
            q,
            'Source',
            `${q.text.replace(/\s+/g, ' ').trim()} Source (checked ${q.checkedAt})`,
            `${surfaceCtx} qualifier[${qIdx}]`,
          );
        }
      }
    }
  } else {
    assert.equal(availabilitySections.length, 0, `${row.id}: unexpected Availability section`);
    assert.equal(allSurfaceNodes.length, 0, `${row.id}: unexpected [data-model-surface]`);
  }

  // Successor, independentResults, and vendor claims unique evidence binding.
  const successorNodes = findAllNodes(page, n => hasAttr(n, 'data-model-successor'));
  if (row.successor) {
    assert.equal(successorNodes.length, 1, `${row.id}: expected exactly one [data-model-successor]`);
    const succChildren = elementChildren(successorNodes[0]);
    assert.deepEqual(succChildren.map(c => c.tagName), ['a', 'a', 'time'], `${row.id} [data-model-successor]: expected [<a>, <a>, <time>]`);
    assert.ok(succChildren.every(c => elementChildren(c).length === 0), `${row.id} [data-model-successor]: nested elements inside evidence children are forbidden`);
    assert.equal(findAllNodes(successorNodes[0], n => n.tagName === 'a').length, 2, `${row.id} [data-model-successor]: expected exactly two <a> links`);
    assert.equal(findAllNodes(successorNodes[0], n => n.tagName === 'time').length, 1, `${row.id} [data-model-successor]: expected exactly one <time>`);
    assert.ok((attr(succChildren[0], 'href') ?? '').endsWith(`/models/${row.successor.id}/`), `${row.id} [data-model-successor]: model link mismatch`);
    assert.equal(normalizedText(succChildren[0]), row.successor.name, `${row.id} [data-model-successor]: model name mismatch`);
    assert.equal(attr(succChildren[1], 'href'), row.successor.sourceUrl, `${row.id} [data-model-successor]: vendor link mismatch`);
    assert.equal(attr(succChildren[2], 'datetime'), row.successor.checkedAt, `${row.id} [data-model-successor]: <time> mismatch`);
    assert.equal(normalizedText(succChildren[2]), row.successor.checkedAt, `${row.id} [data-model-successor]: <time> text mismatch`);
  } else {
    assert.equal(successorNodes.length, 0, `${row.id}: unexpected [data-model-successor]`);
  }

  const independentNodes = findAllNodes(page, n => hasAttr(n, 'data-independent-results'));
  if (row.independentResults) {
    assert.equal(independentNodes.length, 1, `${row.id}: expected exactly one [data-independent-results]`);
    assertUniqueDomEvidence(
      independentNodes[0],
      row.independentResults,
      'See Artificial Analysis',
      `Independent results: See Artificial Analysis (checked ${row.independentResults.checkedAt}).`,
      `${row.id} [data-independent-results]`,
    );
  } else {
    assert.equal(independentNodes.length, 0, `${row.id}: unexpected [data-independent-results]`);
  }

  const claimSections = findAllNodes(page, n => attr(n, 'aria-label') === 'Vendor claims');
  const claimNodes = findAllNodes(page, n => hasAttr(n, 'data-vendor-claim'));
  const expectedClaimsCount = row.claims?.length ?? 0;
  assert.equal(claimNodes.length, expectedClaimsCount, `${row.id}: [data-vendor-claim] count mismatch`);
  if (expectedClaimsCount > 0) {
    assert.equal(claimSections.length, 1, `${row.id}: expected exactly one Vendor claims section`);
    assert.equal(directText(claimSections[0]), '', `${row.id}: unexpected direct text inside Vendor claims section`);
    assert.deepEqual(elementChildren(claimSections[0]).map(c => c.tagName), ['h2', 'p', 'ul'], `${row.id}: Vendor claims section structure mismatch`);
    const claimsUl = elementChildren(claimSections[0])[2];
    assert.equal(directText(claimsUl), '', `${row.id}: unexpected direct text inside Vendor claims <ul>`);
    assert.deepEqual(elementChildren(claimsUl), claimNodes, `${row.id}: all [data-vendor-claim] items must be direct children of Vendor claims <ul>`);
    for (const [idx, claim] of (row.claims ?? []).entries()) {
      const claimNode = claimNodes[idx];
      const claimDirectChildren = elementChildren(claimNode);
      assert.deepEqual(claimDirectChildren.map(c => c.tagName), ['a', 'time', 'time', 'p'], `${row.id} claim[${idx}]: unexpected child elements`);
      assert.ok(claimDirectChildren.every(c => elementChildren(c).length === 0), `${row.id} claim[${idx}]: nested elements inside claim children are forbidden`);
      const claimLinks = findAllNodes(claimNode, n => n.tagName === 'a');
      assert.equal(claimLinks.length, 1, `${row.id} claim[${idx}]: expected exactly one <a>`);
      assert.equal(attr(claimLinks[0], 'href'), claim.sourceUrl, `${row.id} claim[${idx}]: <a href> mismatch`);
      assert.equal(normalizedText(claimLinks[0]), 'Source', `${row.id} claim[${idx}]: <a> label mismatch`);
      const claimTimes = findAllNodes(claimNode, n => n.tagName === 'time');
      assert.equal(claimTimes.length, 2, `${row.id} claim[${idx}]: expected reported and checked <time> elements`);
      assert.equal(attr(claimTimes[0], 'datetime'), claim.reportedAt, `${row.id} claim[${idx}]: reportedAt mismatch`);
      assert.equal(normalizedText(claimTimes[0]), claim.reportedAt, `${row.id} claim[${idx}]: reportedAt text mismatch`);
      assert.equal(attr(claimTimes[1], 'datetime'), claim.checkedAt, `${row.id} claim[${idx}]: checkedAt mismatch`);
      assert.equal(normalizedText(claimTimes[1]), claim.checkedAt, `${row.id} claim[${idx}]: checkedAt text mismatch`);
      assert.ok(normalizedText(claimNode).includes(claim.text.replace(/\s+/g, ' ').trim()), `${row.id} claim[${idx}]: text mismatch`);
    }
  } else {
    assert.equal(claimSections.length, 0, `${row.id}: unexpected Vendor claims section`);
  }

  // Outer model page <section> 1-for-1 structural accounting so unaccounted paragraphs, tables, or sections cannot inject unverified figures.
  const outerSection = h1Nodes[0].parentNode;
  assert.ok(outerSection && outerSection.tagName === 'section', `${row.id}: expected <h1> inside outer model <section>`);
  assert.equal(directText(outerSection), '', `${row.id}: unexpected direct text inside outer model <section>`);
  const hasBenchmarks = getModelBenchmarks(row.id).length > 0;
  const expectedOuterLayout: string[] = [
    'a',
    'h1',
    ...(row.summary ? ['p'] : []),
    ...(row.successor ? ['p[successor]'] : []),
    'p',
    ...(row.fields.status?.value === 'retired' ? ['p'] : []),
    'section[model-specifications]',
    priceSource ? 'section[model-pricing]' : 'p',
    ...(row.availability && row.availability.length > 0 ? ['section[model-availability]'] : []),
    hasBenchmarks ? 'section[model-benchmarks]' : 'p',
    ...(row.independentResults ? ['p[independent]'] : []),
    ...(expectedClaimsCount > 0 ? ['section[Vendor claims]'] : []),
  ];
  const outerChildren = elementChildren(outerSection);
  const actualOuterLayout = outerChildren.map(child => {
    if (child.tagName === 'section') return `section[${attr(child, 'aria-labelledby') ?? attr(child, 'aria-label') ?? ''}]`;
    if (child.tagName === 'p' && hasAttr(child, 'data-model-successor')) return 'p[successor]';
    if (child.tagName === 'p' && hasAttr(child, 'data-independent-results')) return 'p[independent]';
    return child.tagName ?? '';
  });
  assert.deepEqual(
    actualOuterLayout,
    expectedOuterLayout,
    `${row.id}: outer model <section> children must match expected structure without unaccounted elements`,
  );
  const backLinkEl = outerChildren[0];
  assert.equal(elementChildren(backLinkEl).length, 0, `${row.id}: nested elements inside All models <a> are forbidden`);
  assert.equal(normalizedText(backLinkEl), 'All models', `${row.id}: back link label mismatch`);
  assert.ok((attr(backLinkEl, 'href') ?? '').endsWith('models/'), `${row.id}: back link href mismatch`);

  let outerIdx = 2;
  if (row.summary) {
    const summaryEl = outerChildren[outerIdx++];
    assert.equal(elementChildren(summaryEl).length, 0, `${row.id}: nested elements inside summary <p> are forbidden`);
    assert.equal(normalizedText(summaryEl), row.summary.replace(/\s+/g, ' ').trim(), `${row.id}: rendered summary mismatch`);
  }
  if (row.successor) outerIdx++;
  const statusConfirmEl = outerChildren[outerIdx++];
  if (priceSource) {
    assert.equal(elementChildren(statusConfirmEl).length, 0, `${row.id}: unexpected nested elements in confirmation <p>`);
    assert.equal(
      normalizedText(statusConfirmEl),
      row.fields.name.verification === 'verified'
        ? 'Vendor-confirmed model.'
        : 'Discovery only. This exact model has not been verified from a readable vendor page.',
      `${row.id}: confirmation <p> text mismatch`,
    );
  } else {
    assert.deepEqual(elementChildren(statusConfirmEl).map(c => c.tagName), ['a'], `${row.id}: expected Official source <a> in confirmation <p>`);
    const officialLink = elementChildren(statusConfirmEl)[0];
    assert.equal(elementChildren(officialLink).length, 0, `${row.id}: nested elements inside Official source <a> are forbidden`);
    assert.equal(attr(officialLink, 'href'), specSource.sourceUrl, `${row.id}: Official source <a href> mismatch`);
    const expectedPrefix = row.fields.name.verification === 'verified'
      ? 'Vendor-confirmed model.'
      : 'Discovery only. This exact model has not been verified from a readable vendor page.';
    assert.equal(normalizedText(statusConfirmEl), `${expectedPrefix} Official source.`, `${row.id}: confirmation <p> text mismatch`);
  }
  if (row.fields.status?.value === 'retired') {
    const retiredEl = outerChildren[outerIdx++];
    assert.equal(elementChildren(retiredEl).length, 0, `${row.id}: nested elements inside retired <p> are forbidden`);
    assert.equal(
      normalizedText(retiredEl),
      "Retired model. Its replacement's specifications and prices are not attributed to this release.",
      `${row.id}: retired <p> text mismatch`,
    );
  }
  outerIdx++; // section[model-specifications]
  const pricingOrFallbackEl = outerChildren[outerIdx++];
  if (!priceSource) {
    assert.equal(elementChildren(pricingOrFallbackEl).length, 0, `${row.id}: nested elements inside unpriced fallback <p> are forbidden`);
    assert.equal(normalizedText(pricingOrFallbackEl), 'Pricing has yet to be verified for this release.', `${row.id}: unpriced fallback <p> text mismatch`);
  }
  if (row.availability && row.availability.length > 0) outerIdx++;
  const benchmarksOrFallbackEl = outerChildren[outerIdx++];
  if (!hasBenchmarks) {
    assert.equal(elementChildren(benchmarksOrFallbackEl).length, 0, `${row.id}: nested elements inside unscored benchmark fallback <p> are forbidden`);
    assert.equal(
      normalizedText(benchmarksOrFallbackEl),
      'No score yet. No benchmark result with a verified source is available.',
      `${row.id}: unscored benchmark fallback <p> text mismatch`,
    );
  }

  assert.ok(!html.includes('"@type":"Offer"'), `${row.id} must not emit an unsupported price offer`);
}

type DirectoryModelSpec = { id: string; name: string; apiId?: string };

function rowMentionsModel(node: DomNode, spec: DirectoryModelSpec): boolean {
  const links = findAllNodes(node, n => n.tagName === 'a').map(n => attr(n, 'href') ?? '');
  if (links.some(href => href.endsWith(`/models/${spec.id}/`) || href.endsWith(`/models/${spec.id}`))) {
    return true;
  }
  const tokens = [spec.id, spec.name, ...(spec.apiId ? [spec.apiId] : [])];
  const candidateStrings = [
    normalizedText(node),
    spacedText(node),
    attr(node, 'data-name') ?? '',
    attr(node, 'data-filter') ?? '',
  ];
  return candidateStrings.some(haystack => tokens.some(token => containsEntityToken(haystack, token)));
}

function validateBuiltModelsDirectoryDom(
  indexHtml: string,
  requiredModels: ReadonlyArray<DirectoryModelSpec>,
  excludedReviewedModels: ReadonlyArray<{ id: string; name?: string } | string>,
  options: { expectTrackedReleasesSection?: boolean; allowedTableModelIds?: ReadonlySet<string> } = {},
) {
  const expectTrackedReleasesSection = options.expectTrackedReleasesSection ?? true;
  const allowedTableModelIds = options.allowedTableModelIds ?? new Set<string>();
  const doc = parse(indexHtml) as unknown as DomNode;
  const deskSections = findAllNodes(
    doc,
    n => n.tagName === 'section' && (attr(n, 'class') ?? '').split(/\s+/).includes('desk-section'),
  );
  assert.equal(
    deskSections.length,
    expectTrackedReleasesSection ? 3 : 2,
    `/models/ directory: expected ${expectTrackedReleasesSection ? 3 : 2} .desk-section containers`,
  );

  const trackedSections = findAllNodes(doc, n => attr(n, 'aria-labelledby') === 'tracked-releases-title');
  if (expectTrackedReleasesSection) {
    assert.equal(trackedSections.length, 1, '/models/ directory: missing [aria-labelledby="tracked-releases-title"]');
    const trackedSection = trackedSections[0];
    const trackedHeading = requireSection(trackedSection, 'id', 'tracked-releases-title', '/models/ Recent model releases');
    assert.equal(normalizedText(trackedHeading), 'Recent model releases', '/models/ Recent model releases heading mismatch');
    const trackedItems = findAllNodes(trackedSection, n => n.tagName === 'li');
    assert.ok(trackedItems.length > 0, '/models/ Recent model releases must contain at least one <li> when rendered');
    for (const model of requiredModels) {
      assert.equal(
        trackedItems.some(li => rowMentionsModel(li, model)) || rowMentionsModel(trackedSection, model),
        false,
        `${model.id} leaked into Recent model releases`,
      );
    }
  } else {
    assert.equal(trackedSections.length, 0, '/models/ directory: unexpected tracked-releases section when no untracked releases remain');
    assert.equal(findNode(doc, n => attr(n, 'id') === 'tracked-releases-title'), undefined, '/models/ directory: stray #tracked-releases-title');
    const headings = findAllNodes(doc, n => /^h[1-6]$/.test(n.tagName ?? '')).map(normalizedText);
    assert.equal(
      headings.some(text => /recent model releases/i.test(text)),
      false,
      '/models/ directory: Recent model releases heading rendered without [aria-labelledby="tracked-releases-title"]',
    );
    assert.equal(
      (spacedText(doc).includes('Awaiting official source') || normalizedText(doc).includes('Awaiting official source')),
      false,
      '/models/ directory: Awaiting official source rendered outside tracked-releases section',
    );
  }

  const reviewedSections = findAllNodes(doc, n => attr(n, 'aria-labelledby') === 'reviewed-models-title');
  assert.equal(reviewedSections.length, 1, '/models/ directory: expected exactly one [aria-labelledby="reviewed-models-title"]');
  const reviewedSection = reviewedSections[0];
  assert.equal(
    (spacedText(reviewedSection).includes('Awaiting official source') || normalizedText(reviewedSection).includes('Awaiting official source')),
    false,
    '/models/ directory: Vendor field reviews must never render Awaiting official source',
  );
  const reviewedItems = findAllNodes(reviewedSection, n => n.tagName === 'li');
  for (const model of requiredModels) {
    const matching = reviewedItems.filter(li => rowMentionsModel(li, model));
    assert.equal(matching.length, 1, `${model.id}: expected exactly one entry in Vendor field reviews`);
    assert.deepEqual(elementChildren(matching[0]).map(c => c.tagName), ['a'], `${model.id}: Vendor field reviews <li> must contain only [<a>]`);
    const link = elementChildren(matching[0])[0];
    assert.equal(elementChildren(link).length, 0, `${model.id}: nested elements inside Vendor field reviews <a> are forbidden`);
    assert.ok((attr(link, 'href') ?? '').endsWith(`/models/${model.id}/`), `${model.id}: missing /models/${model.id}/ link in Vendor field reviews`);
    assert.equal(normalizedText(link), model.name, `${model.id}: link text mismatch in Vendor field reviews`);
    assert.equal(normalizedText(matching[0]), `${model.name} - Vendor-confirmed identity`, `${model.id}: status mismatch in Vendor field reviews`);
  }
  for (const rawExtra of excludedReviewedModels) {
    const extra: DirectoryModelSpec = typeof rawExtra === 'string' ? { id: rawExtra, name: rawExtra } : { id: rawExtra.id, name: rawExtra.name ?? rawExtra.id };
    const found = reviewedItems.some(li => rowMentionsModel(li, extra)) || rowMentionsModel(reviewedSection, extra);
    assert.equal(found, false, `${extra.id}: out-of-scope model must not appear in Vendor field reviews`);
  }

  const allTables = findAllNodes(doc, n => n.tagName === 'table');
  assert.equal(allTables.length, 1, '/models/ directory: expected exactly one directory <table>');
  const directoryTable = allTables[0];
  assert.equal(attr(directoryTable, 'id'), 'model-directory-table', '/models/ directory: missing [id="model-directory-table"]');
  assert.equal(directText(directoryTable), '', '/models/ directory: unexpected direct text inside #model-directory-table');
  assert.deepEqual(
    elementChildren(directoryTable).map(c => c.tagName),
    ['thead', 'tbody'],
    '/models/ directory: #model-directory-table must contain only [<thead>, <tbody>] without <tfoot>, <caption>, or extra sections',
  );
  const [, tableBody] = elementChildren(directoryTable);
  assert.equal(attr(tableBody, 'id'), 'model-directory-body', '/models/ directory: missing [id="model-directory-body"]');

  const tableRows = findAllNodes(tableBody, n => n.tagName === 'tr');
  assert.ok(tableRows.length > 0, '/models/ directory: #model-directory-body must contain tracked rows');
  for (const tr of tableRows) {
    assert.ok(hasAttr(tr, 'data-model-row'), '/models/ directory: every row in #model-directory-body must carry [data-model-row]');
  }
  assert.equal(
    findAllNodes(doc, n => hasAttr(n, 'data-model-row')).length,
    tableRows.length,
    '/models/ directory: detached [data-model-row] outside #model-directory-body',
  );
  assert.equal(
    (spacedText(directoryTable).includes('Awaiting official source') || normalizedText(directoryTable).includes('Awaiting official source')),
    false,
    '/models/ directory: #model-directory-table must never render Awaiting official source',
  );

  const directoryThead = elementChildren(directoryTable)[0];
  for (const model of requiredModels) {
    assert.equal(rowMentionsModel(directoryThead, model), false, `${model.id} leaked into #model-directory-table <thead>`);
    const matchingRows = tableRows.filter(tr => rowMentionsModel(tr, model));
    if (!allowedTableModelIds.has(model.id)) {
      assert.equal(matchingRows.length, 0, `${model.id} leaked duplicate or unreviewed row into #model-directory-body`);
    } else {
      assert.equal(matchingRows.length, 1, `${model.id}: expected at most one synced row in #model-directory-body`);
      const rowLink = findNode(matchingRows[0], n => n.tagName === 'a' && (attr(n, 'href') ?? '').endsWith(`/models/${model.id}/`));
      assert.ok(rowLink, `${model.id}: synced #model-directory-body row missing /models/${model.id}/ anchor`);
      assert.equal(normalizedText(rowLink), model.name, `${model.id}: synced #model-directory-body anchor text mismatch`);
    }
  }
}

const ISO_TZ_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function parseTzIsoTimestamp(isoTimestamp: string, context: string): { ms: number; utcDay: string } {
  assert.match(isoTimestamp, ISO_TZ_DATETIME_RE, `${context}: ${isoTimestamp} must be a timezone-aware ISO date-time`);
  assert.ok(isCalendarDay(isoTimestamp.slice(0, 10)), `${context}: invalid calendar date in ${isoTimestamp}`);
  const ms = Date.parse(isoTimestamp);
  assert.ok(Number.isFinite(ms), `${context}: invalid ISO timestamp ${isoTimestamp}`);
  const utcDay = new Date(ms).toISOString().slice(0, 10);
  assert.ok(isCalendarDay(utcDay), `${context}: invalid UTC calendar day ${utcDay}`);
  return { ms, utcDay };
}

function validatePriceSnapshotChronology(
  priceLedger: { generated_at: string; rows: ReadonlyArray<{ checked_at: string }> },
  pricesHtml: string,
  nowMs = Date.now(),
) {
  const maxCheckedAt = priceLedger.rows.reduce((acc, row) => (row.checked_at > acc ? row.checked_at : acc), '');
  const { ms: ledgerMs, utcDay: ledgerUtcDay } = parseTzIsoTimestamp(priceLedger.generated_at, 'model-prices.json generated_at');
  assert.ok(
    ledgerUtcDay >= maxCheckedAt,
    `model-prices.json generated_at ${priceLedger.generated_at} (UTC ${ledgerUtcDay}) precedes max checked_at ${maxCheckedAt}`,
  );
  assert.ok(
    ledgerMs <= nowMs,
    `model-prices.json generated_at ${priceLedger.generated_at} is in the future relative to ${new Date(nowMs).toISOString()}`,
  );

  const pricesDoc = parse(pricesHtml) as unknown as DomNode;
  const coverageSection = requireSection(pricesDoc, 'aria-labelledby', 'price-coverage-title', '/model-prices/');
  const snapshotTimes = findAllNodes(coverageSection, n => n.tagName === 'time');
  assert.equal(snapshotTimes.length, 1, '/model-prices/ expected exactly one snapshot <time>');
  const snapshotTime = snapshotTimes[0];
  assert.equal(elementChildren(snapshotTime).length, 0, '/model-prices/ nested elements inside snapshot <time> are forbidden');
  const snapshotAttr = attr(snapshotTime, 'datetime') ?? '';
  assert.equal(snapshotAttr, priceLedger.generated_at, '/model-prices/ snapshot datetime must match model-prices.json generated_at');
  const { ms: snapshotMs, utcDay: snapshotUtcDay } = parseTzIsoTimestamp(snapshotAttr, '/model-prices/ snapshot datetime');
  assert.ok(snapshotUtcDay >= maxCheckedAt, `/model-prices/ snapshot ${snapshotAttr} precedes latest checked_at ${maxCheckedAt}`);
  assert.ok(snapshotMs <= nowMs, `/model-prices/ snapshot ${snapshotAttr} is in the future relative to ${new Date(nowMs).toISOString()}`);
}

function extractMonetaryAndMultiplierTokens(text: string): string[] {
  return Array.from(text.matchAll(/\$\d+(?:,\d{3})*(?:\.\d+)?|\b\d+(?:\.\d+)?(?:x|×)(?![a-z0-9])/gi), m => m[0]);
}

type ExpectedAvailabilityEntry = {
  surface: string;
  value: string;
  sourceUrl: string;
};

type ExpectedLedgerEntry = {
  id: string;
  provider: string;
  product: string;
  modelId: string;
  variant: string;
  notes: string;
  notesMonetaryTokens: readonly string[];
};

type Hub614ExpectedRecord = {
  id: (typeof hub614DecemberIds)[number];
  pageOnly: boolean;
  summary: string;
  name: string;
  providerId: string;
  apiId: string;
  released: string;
  releaseUrl: string;
  specUrl: string;
  cutoffUrl?: string;
  openSourceUrl: string;
  priceUrl: string;
  conditionsUrl: string;
  knowledgeCutoff?: string;
  contextWindow: number | null;
  maxOutput: number | null;
  modality: string;
  openSource: boolean | null;
  apiAvailable: boolean;
  status: string;
  category: string;
  inputPrice: number;
  outputPrice: number;
  cachedInputPrice: number;
  cacheWritePrice?: number;
  pricingConditions: string | null;
  pricingConditionsMonetaryTokens: readonly string[];
  reasons: Readonly<Record<string, string>>;
  reasonMonetaryTokens: Readonly<Record<string, readonly string[]>>;
  availability?: ReadonlyArray<ExpectedAvailabilityEntry>;
  ledger: ExpectedLedgerEntry | null;
};

const HUB_614_EXPECTED_MATRIX: ReadonlyArray<Hub614ExpectedRecord> = [
  {
    id: 'claude-opus-5.6',
    pageOnly: true,
    summary: "Anthropic's Claude Opus 5.6 handles long-running agentic coding, analysis, visual reasoning and design tasks across text and image inputs.",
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
    maxOutput: null,
    modality: 'text,vision',
    openSource: null,
    apiAvailable: true,
    status: 'active',
    category: 'llm',
    inputPrice: 4,
    outputPrice: 20,
    cachedInputPrice: 0.2,
    cacheWritePrice: 5,
    pricingConditions: 'Standard global routing covers the entire 1M token window at a single flat rate. Batch API halves input and output ($2 / $10 per 1M tokens). Fast mode ($8 input and $40 output per 1M tokens; not available with the Batch API) applies on Claude Models on Google Cloud (Anthropic managed) and is not yet available on the native Claude Platform. US-only data residency (inference_geo = us) adds a 1.1x multiplier.',
    pricingConditionsMonetaryTokens: ['$2', '$10', '$8', '$40', '1.1x'],
    reasons: {
      knowledgeCutoff: 'Anthropic lists Oct 2026 as both reliable knowledge cutoff and training data cutoff.',
      contextWindow: "Anthropic's documentation states shorthand '1M tokens' without specifying an exact integer token count.",
      maxOutput: "Anthropic's documentation states shorthand '128K tokens' without specifying an exact integer token count.",
      modality: 'Input: text and images. Output: text.',
      openSource: 'Anthropic documents hosted API and cloud platform access only and states no open-weight licence.',
      cachedInputPrice: 'Cache hits and refreshes ($0.20 / MTok).',
      cacheWritePrice: '5-minute prompt cache write ($5 / MTok); 1-hour cache write is $8 / MTok.',
    },
    reasonMonetaryTokens: {
      cachedInputPrice: ['$0.20'],
      cacheWritePrice: ['$5', '$8'],
    },
    availability: undefined,
    ledger: {
      id: 'anthropic:claude-opus-5-6',
      provider: 'Anthropic',
      product: 'Claude Opus 5.6',
      modelId: 'claude-opus-5-6',
      variant: 'standard',
      notes: 'Cache writes: $5 (5 min), $8 (1 hour). Fast mode ($8 input, $40 output; unavailable with Batch API) applies on Google Cloud (Anthropic managed) and is not yet available on the native Claude Platform. Batch API halves input and output.',
      notesMonetaryTokens: ['$5', '$8', '$8', '$40'],
    },
  },
  {
    id: 'claude-sonnet-5.6',
    pageOnly: true,
    summary: "Anthropic's Claude Sonnet 5.6 pairs adaptive thinking with fast text and image reasoning across coding, agent and enterprise workloads.",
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
    maxOutput: null,
    modality: 'text,vision',
    openSource: null,
    apiAvailable: true,
    status: 'active',
    category: 'llm',
    inputPrice: 2,
    outputPrice: 10,
    cachedInputPrice: 0.1,
    cacheWritePrice: 2.5,
    pricingConditions: 'Standard global routing covers the entire 1M token window at a single flat rate. Batch API halves input and output ($1 / $5 per 1M tokens). US-only data residency (inference_geo = us) adds a 1.1x multiplier.',
    pricingConditionsMonetaryTokens: ['$1', '$5', '1.1x'],
    reasons: {
      knowledgeCutoff: 'Anthropic lists Oct 2026 as both reliable knowledge cutoff and training data cutoff.',
      contextWindow: "Anthropic's documentation states shorthand '1M tokens' without specifying an exact integer token count.",
      maxOutput: "Anthropic's documentation states shorthand '128K tokens' without specifying an exact integer token count.",
      modality: 'Input: text and images. Output: text.',
      openSource: 'Anthropic documents hosted API and cloud platform access only and states no open-weight licence.',
      cachedInputPrice: 'Cache hits and refreshes ($0.10 / MTok).',
      cacheWritePrice: '5-minute prompt cache write ($2.50 / MTok); 1-hour cache write is $4 / MTok.',
    },
    reasonMonetaryTokens: {
      cachedInputPrice: ['$0.10'],
      cacheWritePrice: ['$2.50', '$4'],
    },
    availability: undefined,
    ledger: {
      id: 'anthropic:claude-sonnet-5-6',
      provider: 'Anthropic',
      product: 'Claude Sonnet 5.6',
      modelId: 'claude-sonnet-5-6',
      variant: 'standard',
      notes: 'Cache writes: $2.50 (5 min), $4 (1 hour). Batch API halves input and output.',
      notesMonetaryTokens: ['$2.50', '$4'],
    },
  },
  {
    id: 'gemini-helium',
    pageOnly: true,
    summary: "Google's Gemini Helium handles high-volume multimodal and agentic workloads across text, image, video, audio and document inputs.",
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
    maxOutput: null,
    modality: 'text,vision,video,audio',
    openSource: null,
    apiAvailable: true,
    status: 'active',
    category: 'llm',
    inputPrice: 1.5,
    outputPrice: 7.5,
    cachedInputPrice: 0.075,
    cacheWritePrice: undefined,
    pricingConditions: 'Standard paid-tier rates; the free tier is free of charge and used to improve Google products. Batch and Flex cost $0.75 input, $3.75 output and $0.0375 implicit cache per 1M tokens; Priority costs $2.70 input, $13.50 output and $0.135 implicit cache per 1M tokens.',
    pricingConditionsMonetaryTokens: ['$0.75', '$3.75', '$0.0375', '$2.70', '$13.50', '$0.135'],
    reasons: {
      knowledgeCutoff: "Google DeepMind's model card states a March 2026 knowledge cutoff.",
      contextWindow: 'Unified input and output token limit of 1,048,576 tokens.',
      maxOutput: "Google documents configuration-dependent output limits rather than one unconditional maximum: Gemini API lists 65,536 tokens default per request and up to 1,048,576 shared across the unified 1M-token context window, while Google DeepMind's model card lists up to 128K default synchronous output tokens and up to 1M through background long decode.",
      modality: 'Inputs: text, image, video, audio and documents (PDF, Office, OpenDocument). Output: text.',
      openSource: 'Google documents hosted API and product access without an open-weight licence.',
      status: 'Listed as Stable: gemini-helium.',
      outputPrice: 'Includes thinking tokens.',
      cachedInputPrice: 'Implicit context caching only; explicit caching is not supported.',
    },
    reasonMonetaryTokens: {
      outputPrice: [],
      cachedInputPrice: [],
    },
    availability: [
      {
        surface: 'Gemini API',
        value: 'Stable model ID gemini-helium; 65,536 default output tokens per request, up to 1,048,576 tokens shared across the unified input/output context window.',
        sourceUrl: 'https://ai.google.dev/gemini-api/docs/models/gemini-helium',
      },
      {
        surface: 'Model card output modes',
        value: '1M unified context window with up to 128K default synchronous output tokens and up to 1M tokens via background long decode.',
        sourceUrl: 'https://deepmind.google/models/model-cards/gemini-helium/',
      },
    ],
    ledger: {
      id: 'google:gemini-helium',
      provider: 'Google',
      product: 'Gemini Helium',
      modelId: 'gemini-helium',
      variant: 'paid tier',
      notes: 'Paid tier Standard rates; free tier is free of charge and used to improve Google products. Implicit context caching only (explicit caching is not supported). Batch and Flex: $0.75 input, $3.75 output, $0.0375 cache. Priority: $2.70 input, $13.50 output, $0.135 cache.',
      notesMonetaryTokens: ['$0.75', '$3.75', '$0.0375', '$2.70', '$13.50', '$0.135'],
    },
  },
  {
    id: 'mistral-5-flash',
    pageOnly: false,
    summary: 'Mistral 5 Flash is an open-weight 422B (24B active) Mixture-of-Experts model released in public preview on 17 December 2026 under the Mistral Ecosystem Open-Weight 5 licence and served via the Mistral API as mistral-5-flash.',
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
    maxOutput: null,
    modality: 'text,vision',
    openSource: true,
    apiAvailable: true,
    status: 'preview',
    category: 'llm',
    inputPrice: 0.21,
    outputPrice: 0.6,
    cachedInputPrice: 0.025,
    cacheWritePrice: undefined,
    pricingConditions: null,
    pricingConditionsMonetaryTokens: [],
    reasons: {
      contextWindow: "Mistral's model page displays rounded shorthand ('Context window 1M', 'Max input 1M', 'Max output 256K') rather than exact integer token counts.",
      maxOutput: "Mistral's model page displays rounded shorthand ('Context window 1M', 'Max input 1M', 'Max output 256K') rather than exact integer token counts.",
      pricingConditions: "Neither Mistral's launch announcement nor model documentation states context-length surcharges or special tier conditions on the preview USD per-1M-token API rates.",
    },
    reasonMonetaryTokens: {
      pricingConditions: [],
    },
    availability: undefined,
    ledger: null,
  },
  {
    id: 'mistral-5-nano',
    pageOnly: false,
    summary: 'Mistral 5 Nano is an open-weight 95B (6.7B active) Mixture-of-Experts model released in public preview on 17 December 2026 under the Mistral Ecosystem Open-Weight 5 licence and served via the Mistral API as mistral-5-nano.',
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
    maxOutput: null,
    modality: 'text,vision',
    openSource: true,
    apiAvailable: true,
    status: 'preview',
    category: 'llm',
    inputPrice: 0.105,
    outputPrice: 0.3,
    cachedInputPrice: 0.0125,
    cacheWritePrice: undefined,
    pricingConditions: null,
    pricingConditionsMonetaryTokens: [],
    reasons: {
      contextWindow: "Mistral's model page displays rounded shorthand ('Context window 1M', 'Max input 1M', 'Max output 256K') rather than exact integer token counts.",
      maxOutput: "Mistral's model page displays rounded shorthand ('Context window 1M', 'Max input 1M', 'Max output 256K') rather than exact integer token counts.",
      pricingConditions: "Neither Mistral's launch announcement nor model documentation states context-length surcharges or special tier conditions on the preview USD per-1M-token API rates.",
    },
    reasonMonetaryTokens: {
      pricingConditions: [],
    },
    availability: undefined,
    ledger: null,
  },
];

// Frozen 2026-12-25 ledger and HTML fixtures for deterministic historical negative tests (decoupled from future live ledger refreshes).
const FROZEN_DEC_2026_PRICE_LEDGER = {
  schema: 'model-prices/v2',
  generated_at: '2026-12-25T16:40:00Z',
  stale_after_days: 7,
  rows: [
    {
      id: 'anthropic:claude-opus-5-6',
      provider: 'Anthropic',
      product: 'Claude Opus 5.6',
      model_id: 'claude-opus-5-6',
      category: 'text',
      unit: 'usd_per_1m_tokens',
      variant: 'standard',
      effective_from: null,
      effective_to: null,
      prices: { input: 4, cached_input: 0.2, output: 20 },
      rate_status: { input: 'verified', cached_input: 'verified', output: 'verified' },
      currency: 'USD',
      source_url: 'https://platform.claude.com/docs/en/about-claude/pricing',
      checked_at: '2026-12-25',
      status: 'verified',
      notes: 'Cache writes: $5 (5 min), $8 (1 hour). Fast mode ($8 input, $40 output; unavailable with Batch API) applies on Google Cloud (Anthropic managed) and is not yet available on the native Claude Platform. Batch API halves input and output.',
    },
    {
      id: 'anthropic:claude-sonnet-5-6',
      provider: 'Anthropic',
      product: 'Claude Sonnet 5.6',
      model_id: 'claude-sonnet-5-6',
      category: 'text',
      unit: 'usd_per_1m_tokens',
      variant: 'standard',
      effective_from: null,
      effective_to: null,
      prices: { input: 2, cached_input: 0.1, output: 10 },
      rate_status: { input: 'verified', cached_input: 'verified', output: 'verified' },
      currency: 'USD',
      source_url: 'https://platform.claude.com/docs/en/about-claude/pricing',
      checked_at: '2026-12-25',
      status: 'verified',
      notes: 'Cache writes: $2.50 (5 min), $4 (1 hour). Batch API halves input and output.',
    },
    {
      id: 'google:gemini-helium',
      provider: 'Google',
      product: 'Gemini Helium',
      model_id: 'gemini-helium',
      category: 'text',
      unit: 'usd_per_1m_tokens',
      variant: 'paid tier',
      effective_from: null,
      effective_to: null,
      prices: { input: 1.5, cached_input: 0.075, output: 7.5 },
      rate_status: { input: 'verified', cached_input: 'verified', output: 'verified' },
      currency: 'USD',
      source_url: 'https://ai.google.dev/gemini-api/docs/pricing',
      checked_at: '2026-12-25',
      status: 'verified',
      notes: 'Paid tier Standard rates; free tier is free of charge and used to improve Google products. Implicit context caching only (explicit caching is not supported). Batch and Flex: $0.75 input, $3.75 output, $0.0375 cache. Priority: $2.70 input, $13.50 output, $0.135 cache.',
    },
  ],
} as const;

function buildPricesCoverageHtmlFixture(generatedAt: string): string {
  return `<!doctype html><html><body><section aria-labelledby="price-coverage-title"><h2 id="price-coverage-title">Price coverage</h2><p>Snapshot generated <time datetime="${generatedAt}">${generatedAt}</time>.</p></section></body></html>`;
}

function buildModelsDirectoryHtmlFixture(
  requiredModels: ReadonlyArray<DirectoryModelSpec>,
  withTrackedReleases: boolean,
): string {
  const trackedBlock = withTrackedReleases
    ? `<section class="desk-section" aria-labelledby="tracked-releases-title"><h2 id="tracked-releases-title">Recent model releases</h2><ul><li>Unreviewed Future Model · Awaiting official source</li></ul></section>`
    : '';
  return `<!doctype html><html><body>${trackedBlock}<section class="desk-section" aria-labelledby="reviewed-models-title"><h2 id="reviewed-models-title">Vendor field reviews</h2><ul>${requiredModels.map(m => `<li><a href="/models/${m.id}/">${m.name}</a> - Vendor-confirmed identity</li>`).join('')}</ul></section><section class="desk-section" aria-labelledby="directory-table-title"><h2 id="directory-table-title">Tracked model directory</h2><table id="model-directory-table"><thead><tr><th scope="col">Model</th><th scope="col">Verification</th></tr></thead><tbody id="model-directory-body"><tr data-model-row data-name="Example Baseline" data-filter="llm"><td><a href="/models/example-baseline/">Example Baseline</a></td><td>Verified</td></tr></tbody></table></section></body></html>`;
}

function validateHub614ExpectedMatrix(
  reviews: ReadonlyArray<ModelFieldReview>,
  priceLedger: { rows: ReadonlyArray<any> },
  today: string,
  options: { checkReleaseSources?: boolean } = {},
) {
  const checkReleaseSources = options.checkReleaseSources ?? true;
  const byId = new Map(reviews.map(row => [row.id, row]));

  for (const spec of HUB_614_EXPECTED_MATRIX) {
    const row = byId.get(spec.id);
    assert.ok(row, `${spec.id} missing`);
    assert.equal(Boolean(row.pageOnly), spec.pageOnly, `${spec.id} pageOnly`);
    assert.equal(row.summary, spec.summary, `${spec.id} summary`);
    assert.equal(row.snapshotStatus, undefined, `${spec.id} unexpected snapshotStatus`);
    assert.equal(row.successor, undefined, `${spec.id} unexpected successor`);
    assert.equal(row.pricingEffective, undefined, `${spec.id} unexpected pricingEffective`);
    assert.equal(row.claims, undefined, `${spec.id} unexpected claims`);
    assert.equal(row.independentResults, undefined, `${spec.id} unexpected independentResults`);

    const expectedKeys = [
      'name', 'providerId', 'apiId', 'released',
      ...(spec.knowledgeCutoff !== undefined ? ['knowledgeCutoff'] : []),
      'contextWindow', 'maxOutput', 'modality', 'openSource',
      'apiAvailable', 'status', 'category',
      'inputPrice', 'outputPrice', 'cachedInputPrice',
      ...(spec.cacheWritePrice !== undefined ? ['cacheWritePrice'] : []),
      'currency', 'pricingUnit', 'pricingConditions',
    ];
    assert.deepEqual(Object.keys(row.fields).sort(), [...expectedKeys].sort(), `${spec.id} unexpected field key set`);

    const expectField = (
      key: string,
      expectedValue: FieldEvidence['value'],
      expectedUrl: string,
    ) => {
      const field = row.fields[key];
      assert.ok(field, `${spec.id} missing ${key}`);
      const expectedVerification = expectedValue === null ? 'unverified' : 'verified';
      assert.equal(field.value, expectedValue, `${spec.id} ${key} value`);
      assert.equal(field.verification, expectedVerification, `${spec.id} ${key} verification`);
      assert.equal(field.sourceUrl, expectedUrl, `${spec.id} ${key} sourceUrl`);
      assert.equal(field.checkedAt, '2026-12-25', `${spec.id} ${key} checkedAt`);
      assertCheckedCalendarDay(field.checkedAt, today, `${spec.id} ${key} checkedAt`);

      const expectedReason = spec.reasons[key];
      assert.equal(field.reason, expectedReason, `${spec.id} ${key} reason`);
      if (key in spec.reasonMonetaryTokens) {
        assert.deepEqual(
          extractMonetaryAndMultiplierTokens(field.reason ?? ''),
          [...spec.reasonMonetaryTokens[key]],
          `${spec.id} ${key} reason monetary figures`,
        );
      }
    };

    expectField('name', spec.name, spec.specUrl);
    expectField('providerId', spec.providerId, spec.specUrl);
    expectField('apiId', spec.apiId, spec.specUrl);
    expectField('released', spec.released, spec.releaseUrl);
    if (checkReleaseSources) {
      assert.equal(reviewedReleaseSources.get(spec.id)?.date, spec.released, `${spec.id} reviewedReleaseSources date`);
      assert.equal(reviewedReleaseSources.get(spec.id)?.url, spec.releaseUrl, `${spec.id} reviewedReleaseSources url`);
    }

    if (spec.knowledgeCutoff !== undefined) {
      expectField('knowledgeCutoff', spec.knowledgeCutoff, spec.cutoffUrl!);
    } else {
      assert.equal(row.fields.knowledgeCutoff, undefined, `${spec.id} knowledgeCutoff must be absent`);
    }

    expectField('contextWindow', spec.contextWindow, spec.specUrl);
    expectField('maxOutput', spec.maxOutput, spec.specUrl);
    expectField('modality', spec.modality, spec.specUrl);
    expectField('openSource', spec.openSource, spec.openSourceUrl);
    expectField('apiAvailable', spec.apiAvailable, spec.specUrl);
    expectField('status', spec.status, spec.specUrl);
    expectField('category', spec.category, spec.specUrl);
    expectField('inputPrice', spec.inputPrice, spec.priceUrl);
    expectField('outputPrice', spec.outputPrice, spec.priceUrl);
    expectField('cachedInputPrice', spec.cachedInputPrice, spec.priceUrl);
    if (spec.cacheWritePrice !== undefined) {
      expectField('cacheWritePrice', spec.cacheWritePrice, spec.priceUrl);
    } else {
      assert.equal(row.fields.cacheWritePrice, undefined, `${spec.id} cacheWritePrice must be absent`);
    }
    expectField('currency', 'USD', spec.priceUrl);
    expectField('pricingUnit', 'per 1M tokens', spec.priceUrl);
    expectField('pricingConditions', spec.pricingConditions, spec.conditionsUrl);
    assert.deepEqual(
      extractMonetaryAndMultiplierTokens(String(row.fields.pricingConditions.value ?? '')),
      [...spec.pricingConditionsMonetaryTokens],
      `${spec.id} pricingConditions monetary figures`,
    );

    if (spec.availability === undefined) {
      assert.equal(row.availability, undefined, `${spec.id} availability must be absent`);
    } else {
      assert.ok(Array.isArray(row.availability), `${spec.id} availability must be an array`);
      assert.equal(row.availability.length, spec.availability.length, `${spec.id} availability count`);
      for (const [idx, expectedAvail] of spec.availability.entries()) {
        const actualAvail = row.availability[idx];
        assert.equal(actualAvail.surface, expectedAvail.surface, `${spec.id} availability[${idx}] surface`);
        assert.equal(actualAvail.value, expectedAvail.value, `${spec.id} availability[${idx}] value`);
        assert.equal(actualAvail.sourceUrl, expectedAvail.sourceUrl, `${spec.id} availability[${idx}] sourceUrl`);
        assert.equal(actualAvail.qualifiers, undefined, `${spec.id} availability[${idx}] unexpected qualifiers`);
        assert.equal(actualAvail.checkedAt, '2026-12-25', `${spec.id} availability[${idx}] checkedAt`);
        assertCheckedCalendarDay(actualAvail.checkedAt, today, `${spec.id} availability[${idx}] checkedAt`);
      }
    }

    if (spec.ledger) {
      const ledgerMatches = priceLedger.rows.filter(r => r.id === spec.ledger!.id);
      assert.equal(ledgerMatches.length, 1, `${spec.ledger.id} must appear exactly once in data/model-prices.json`);
      const ledgerRow = ledgerMatches[0];
      assert.equal(ledgerRow.provider, spec.ledger.provider, `${spec.ledger.id} ledger provider`);
      assert.equal(ledgerRow.product, spec.ledger.product, `${spec.ledger.id} ledger product`);
      assert.equal(ledgerRow.model_id, spec.ledger.modelId, `${spec.ledger.id} ledger model_id`);
      assert.equal(ledgerRow.variant, spec.ledger.variant, `${spec.ledger.id} ledger variant`);
      assert.deepEqual(
        ledgerRow.prices,
        { input: spec.inputPrice, cached_input: spec.cachedInputPrice, output: spec.outputPrice },
        `${spec.ledger.id} ledger prices`,
      );
      assert.deepEqual(
        ledgerRow.rate_status,
        { input: 'verified', cached_input: 'verified', output: 'verified' },
        `${spec.ledger.id} ledger rate_status`,
      );
      assert.equal(ledgerRow.status, 'verified', `${spec.ledger.id} ledger status`);
      assert.equal(ledgerRow.currency, 'USD', `${spec.ledger.id} ledger currency`);
      assert.equal(ledgerRow.unit, 'usd_per_1m_tokens', `${spec.ledger.id} ledger unit`);
      assert.equal(ledgerRow.source_url, spec.priceUrl, `${spec.ledger.id} ledger source_url`);
      assert.equal(ledgerRow.notes, spec.ledger.notes, `${spec.ledger.id} ledger notes`);
      assert.deepEqual(
        extractMonetaryAndMultiplierTokens(String(ledgerRow.notes ?? '')),
        [...spec.ledger.notesMonetaryTokens],
        `${spec.ledger.id} ledger notes monetary figures`,
      );
      assert.ok(
        isCalendarDay(ledgerRow.checked_at) && ledgerRow.checked_at >= row.fields.inputPrice.checkedAt && ledgerRow.checked_at <= today,
        `${spec.ledger.id} ledger checked_at ${ledgerRow.checked_at} out of bounds`,
      );
    }
  }
}

test('Gemini Helium leaves Maximum output unverified rather than publishing the 65,536 default allowance as a maximum', () => {
  const helium = MODEL_PAGE_REVIEWS.find(row => row.id === 'gemini-helium');
  assert.ok(helium, 'gemini-helium missing from MODEL_PAGE_REVIEWS');
  assert.equal(helium.fields.maxOutput.value, null, 'gemini-helium maxOutput must not collapse 65,536 default API allowance into Maximum output (tokens)');
  assert.equal(helium.fields.maxOutput.verification, 'unverified', 'gemini-helium maxOutput verification');
  assert.equal(
    helium.fields.maxOutput.reason,
    "Google documents configuration-dependent output limits rather than one unconditional maximum: Gemini API lists 65,536 tokens default per request and up to 1,048,576 shared across the unified 1M-token context window, while Google DeepMind's model card lists up to 128K default synchronous output tokens and up to 1M through background long decode.",
  );
  assert.equal(helium.availability?.length, 2, 'gemini-helium must record separate API and model-card output regime rows');
  assert.equal(helium.availability?.[0]?.surface, 'Gemini API');
  assert.equal(
    helium.availability?.[0]?.value,
    'Stable model ID gemini-helium; 65,536 default output tokens per request, up to 1,048,576 tokens shared across the unified input/output context window.',
  );
  assert.equal(helium.availability?.[0]?.sourceUrl, 'https://ai.google.dev/gemini-api/docs/models/gemini-helium');
  assert.equal(helium.availability?.[1]?.surface, 'Model card output modes');
  assert.equal(
    helium.availability?.[1]?.value,
    '1M unified context window with up to 128K default synchronous output tokens and up to 1M tokens via background long decode.',
  );
  assert.equal(helium.availability?.[1]?.sourceUrl, 'https://deepmind.google/models/model-cards/gemini-helium/');

  const html = readFileSync(new URL('../dist/models/gemini-helium/index.html', import.meta.url), 'utf8');
  const page = parse(html) as unknown as DomNode;
  const maxOutputRow = requireSection(page, 'data-model-field', 'maxOutput', 'gemini-helium');
  assert.equal(attr(maxOutputRow, 'data-verification'), 'unverified');
  const primaryValue = requireSection(maxOutputRow, 'data-model-value', '', 'gemini-helium maxOutput');
  assert.equal(normalizedText(primaryValue), 'Unverified');
  requireSection(page, 'data-model-surface', 'Gemini API', 'gemini-helium');
  requireSection(page, 'data-model-surface', 'Model card output modes', 'gemini-helium');
  validateBuiltModelPageDom(helium, html);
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
  const priceLedger = JSON.parse(readFileSync(new URL('../data/model-prices.json', import.meta.url), 'utf8'));
  validateHub614ExpectedMatrix(MODEL_PAGE_REVIEWS, priceLedger, todayUtcIso());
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

test('all built reviewed pages (including pageOnly) render each formatted field label, value, section-bound source, check date and unknown reason in its DOM element', () => {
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

test('December 2026 verified releases render section-scoped DOM entries on /models/ and omit Awaiting official source across both non-empty and empty tracked-release states', () => {
  const indexHtml = readFileSync(new URL('../dist/models/index.html', import.meta.url), 'utf8');
  const requiredModels: ReadonlyArray<DirectoryModelSpec> = [
    { id: 'claude-opus-5.6', name: 'Claude Opus 5.6', apiId: 'claude-opus-5-6' },
    { id: 'claude-sonnet-5.6', name: 'Claude Sonnet 5.6', apiId: 'claude-sonnet-5-6' },
    { id: 'gemini-helium', name: 'Gemini Helium', apiId: 'gemini-helium' },
    { id: 'mistral-5-flash', name: 'Mistral 5 Flash', apiId: 'mistral-5-flash' },
    { id: 'mistral-5-nano', name: 'Mistral 5 Nano', apiId: 'mistral-5-nano' },
  ];
  const directoryModels = DIRECTORY_CATEGORIES
    .flatMap(category => getPublicModelsByCategory(category))
    .filter(model => !MODEL_FIELD_REVIEWS.some(review => review.id === model.id));
  const allowedTableModelIds = new Set(directoryModels.map(model => model.id));
  for (const nonPageOnlyId of ['mistral-5-flash', 'mistral-5-nano']) {
    assert.equal(allowedTableModelIds.has(nonPageOnlyId), false, `${nonPageOnlyId} must never enter #model-directory-body`);
  }
  const listedIds = new Set([...directoryModels.map(model => model.id), ...MODEL_PAGE_REVIEWS.map(model => model.id)]);
  const expectedOtherReleases = modelReleaseDesk.releases.filter(release => !listedIds.has(release.id));

  // Supports both non-empty and legitimately empty remaining tracked-release states without breaking when future releases are reviewed (PPX-106 F04).
  validateBuiltModelsDirectoryDom(indexHtml, requiredModels, outOfScopeDecemberModels, {
    expectTrackedReleasesSection: expectedOtherReleases.length > 0,
    allowedTableModelIds,
  });

  // Deterministic fixtures verifying both non-empty and empty tracked-release directory states independently of live release count.
  const deterministicNonEmptyHtml = buildModelsDirectoryHtmlFixture(requiredModels, true);
  const deterministicBaseHtml = buildModelsDirectoryHtmlFixture(requiredModels, false);
  validateBuiltModelsDirectoryDom(deterministicNonEmptyHtml, requiredModels, outOfScopeDecemberModels, {
    expectTrackedReleasesSection: true,
    allowedTableModelIds: new Set(['example-baseline']),
  });
  validateBuiltModelsDirectoryDom(deterministicBaseHtml, requiredModels, outOfScopeDecemberModels, {
    expectTrackedReleasesSection: false,
    allowedTableModelIds: new Set(['example-baseline']),
  });

  for (const { id } of requiredModels) {
    const pageHtml = readFileSync(new URL(`../dist/models/${id}/index.html`, import.meta.url), 'utf8');
    assert.ok(!pageHtml.includes('Awaiting official source'), id + ' still says Awaiting official source');
    assert.ok(pageHtml.includes('Vendor-confirmed model.'), id + ' missing vendor confirmation');
    assert.ok(!pageHtml.includes('"@type":"Offer"'), id + ' must not emit unscoped Offer JSON-LD');
  }
});

test('data/model-prices.json and built /model-prices/ render a snapshot timestamp not older than any checked_at row and not in the future', () => {
  const pricesHtml = readFileSync(new URL('../dist/model-prices/index.html', import.meta.url), 'utf8');
  const priceLedger = JSON.parse(readFileSync(new URL('../data/model-prices.json', import.meta.url), 'utf8'));
  validatePriceSnapshotChronology(priceLedger, pricesHtml, Date.now());
});

test('provenance, expected-matrix, chronology and DOM validators reject all review counterexamples across frozen 2026-12-25 fixtures', () => {
  const fixtureToday = '2026-12-25';
  const fixtureNowMs = Date.parse('2026-12-25T18:45:00Z');
  const frozenReviews = structuredClone(december2026Reviews as ModelFieldReview[]);
  const frozenLedger = structuredClone(FROZEN_DEC_2026_PRICE_LEDGER);
  const frozenPricesHtml = buildPricesCoverageHtmlFixture(frozenLedger.generated_at);

  // Baseline frozen fixture is valid at 2026-12-25T18:45:00Z.
  validateHub614ExpectedMatrix(frozenReviews, frozenLedger, fixtureToday);
  validatePriceSnapshotChronology(frozenLedger, frozenPricesHtml, fixtureNowMs);

  // PPX-106 F05: future scheduled ledger refresh (checked_at=2027-01-15) passes under current clock without breaking frozen 2026-12-25 negative fixtures.
  const refreshed2027Ledger = structuredClone(frozenLedger) as { generated_at: string; rows: Array<any> };
  refreshed2027Ledger.generated_at = '2027-01-15T09:00:00Z';
  for (const r of refreshed2027Ledger.rows) r.checked_at = '2027-01-15';
  validateHub614ExpectedMatrix(frozenReviews, refreshed2027Ledger, '2027-01-15');
  validatePriceSnapshotChronology(
    refreshed2027Ledger,
    buildPricesCoverageHtmlFixture('2027-01-15T09:00:00Z'),
    Date.parse('2027-01-15T12:00:00Z'),
  );

  const opus = structuredClone(frozenReviews.find(row => row.id === 'claude-opus-5.6')!);
  assert.equal(opus.pageOnly, true);

  // Review 225-14 F03 & F04: non-vendor URL, cross-provider vendor URL, rollover date, and blank string must fail.
  const badHostOpus = structuredClone(opus);
  badHostOpus.fields.inputPrice.sourceUrl = 'https://example.com/unrelated-pricing';
  assert.throws(() => validateReviewRecordProvenance(badHostOpus, fixtureToday), /unapproved host example\.com/);

  const crossProviderOpus = structuredClone(opus);
  crossProviderOpus.fields.inputPrice.sourceUrl = 'https://developers.openai.com/api/docs/pricing';
  assert.throws(() => validateReviewRecordProvenance(crossProviderOpus, fixtureToday), /unapproved host developers\.openai\.com for provider anthropic/);

  const feb31Opus = structuredClone(opus);
  feb31Opus.fields.inputPrice.checkedAt = '2026-02-31';
  assert.throws(() => validateReviewRecordProvenance(feb31Opus, fixtureToday), /invalid calendar date 2026-02-31/);

  const emptyStringOpus = structuredClone(opus);
  emptyStringOpus.fields.apiId.value = '   ';
  assert.throws(() => validateReviewRecordProvenance(emptyStringOpus, fixtureToday), /must be a non-empty string/);

  // Re-review PPX-72 N01: fabricated positive-integer maxOutput on any of the five hub #614 models must fail against frozen ledger.
  for (const targetId of hub614DecemberIds) {
    const mutatedReviews = structuredClone(frozenReviews);
    const target = mutatedReviews.find(row => row.id === targetId)!;
    target.fields.maxOutput = {
      value: 262144,
      verification: 'verified',
      sourceUrl: target.fields.maxOutput.sourceUrl,
      checkedAt: fixtureToday,
    };
    validateReviewRecordProvenance(target, fixtureToday);
    assert.throws(
      () => validateHub614ExpectedMatrix(mutatedReviews, frozenLedger, fixtureToday),
      new RegExp(`${escapeRegExp(targetId)} maxOutput value`),
    );
  }

  // PPX-106 F01: negative mutations of Gemini Helium API default, shared context limit, synchronous output, and background long-decode allowance must fail.
  for (const [surfaceIdx, fromSnippet, toSnippet, label] of [
    [0, '65,536 default output tokens', '655,360 default output tokens', 'API default'],
    [0, '1,048,576 tokens shared', '2,097,152 tokens shared', 'shared context limit'],
    [1, '128K default synchronous output tokens', '256K default synchronous output tokens', 'synchronous output'],
    [1, '1M tokens via background long decode', '2M tokens via background long decode', 'background long-decode'],
  ] as const) {
    const mutatedReviews = structuredClone(frozenReviews);
    const helium = mutatedReviews.find(row => row.id === 'gemini-helium')!;
    const original = helium.availability![surfaceIdx].value;
    helium.availability![surfaceIdx].value = original.replace(fromSnippet, toSnippet);
    assert.notEqual(helium.availability![surfaceIdx].value, original, label);
    assert.throws(
      () => validateHub614ExpectedMatrix(mutatedReviews, frozenLedger, fixtureToday),
      new RegExp(`gemini-helium availability\\[${surfaceIdx}\\] value`),
      `expected availability mutation (${label}) to be rejected`,
    );
  }

  // PPX-106 F02: negative mutations of supplementary monetary figures across pricingConditions, field reasons, and ledger notes must fail.
  const reviewMonetaryMutations: ReadonlyArray<{
    id: (typeof hub614DecemberIds)[number];
    field: string;
    prop: 'value' | 'reason';
    from: string;
    to: string;
    expectedError: RegExp;
  }> = [
    {
      id: 'claude-opus-5.6',
      field: 'pricingConditions',
      prop: 'value',
      from: '$8 input and $40 output',
      to: '$80 input and $400 output',
      expectedError: /claude-opus-5\.6 pricingConditions (value|monetary figures)/,
    },
    {
      id: 'claude-opus-5.6',
      field: 'pricingConditions',
      prop: 'value',
      from: '$2 / $10',
      to: '$20 / $100',
      expectedError: /claude-opus-5\.6 pricingConditions (value|monetary figures)/,
    },
    {
      id: 'claude-opus-5.6',
      field: 'pricingConditions',
      prop: 'value',
      from: '1.1x',
      to: '1.5x',
      expectedError: /claude-opus-5\.6 pricingConditions (value|monetary figures)/,
    },
    {
      id: 'claude-opus-5.6',
      field: 'cacheWritePrice',
      prop: 'reason',
      from: '$8 / MTok',
      to: '$80 / MTok',
      expectedError: /claude-opus-5\.6 cacheWritePrice reason/,
    },
    {
      id: 'claude-opus-5.6',
      field: 'cachedInputPrice',
      prop: 'reason',
      from: '$0.20 / MTok',
      to: '$0.40 / MTok',
      expectedError: /claude-opus-5\.6 cachedInputPrice reason/,
    },
    {
      id: 'claude-sonnet-5.6',
      field: 'cacheWritePrice',
      prop: 'reason',
      from: '$4 / MTok',
      to: '$40 / MTok',
      expectedError: /claude-sonnet-5\.6 cacheWritePrice reason/,
    },
    {
      id: 'claude-sonnet-5.6',
      field: 'pricingConditions',
      prop: 'value',
      from: '$1 / $5',
      to: '$10 / $50',
      expectedError: /claude-sonnet-5\.6 pricingConditions (value|monetary figures)/,
    },
    {
      id: 'gemini-helium',
      field: 'pricingConditions',
      prop: 'value',
      from: '$0.75 input, $3.75 output and $0.0375',
      to: '$7.50 input, $37.50 output and $0.375',
      expectedError: /gemini-helium pricingConditions (value|monetary figures)/,
    },
    {
      id: 'gemini-helium',
      field: 'pricingConditions',
      prop: 'value',
      from: '$2.70 input, $13.50 output and $0.135',
      to: '$27.00 input, $135.00 output and $1.35',
      expectedError: /gemini-helium pricingConditions (value|monetary figures)/,
    },
  ];

  for (const mutation of reviewMonetaryMutations) {
    const mutatedReviews = structuredClone(frozenReviews);
    const targetField = mutatedReviews.find(row => row.id === mutation.id)!.fields[mutation.field];
    const currentText = String(targetField[mutation.prop] ?? '');
    const nextText = currentText.replace(mutation.from, mutation.to);
    assert.notEqual(nextText, currentText, `${mutation.id} ${mutation.field}.${mutation.prop}`);
    (targetField as any)[mutation.prop] = nextText;
    assert.throws(
      () => validateHub614ExpectedMatrix(mutatedReviews, frozenLedger, fixtureToday),
      mutation.expectedError,
    );
  }

  for (const [ledgerId, fromSnippet, toSnippet] of [
    ['anthropic:claude-opus-5-6', '$8 input, $40 output', '$80 input, $400 output'],
    ['anthropic:claude-opus-5-6', '$8 (1 hour)', '$80 (1 hour)'],
    ['anthropic:claude-sonnet-5-6', '$4 (1 hour)', '$40 (1 hour)'],
    ['google:gemini-helium', '$0.75 input, $3.75 output, $0.0375 cache', '$7.50 input, $37.50 output, $0.375 cache'],
    ['google:gemini-helium', '$2.70 input, $13.50 output, $0.135 cache', '$27.00 input, $135.00 output, $1.35 cache'],
  ] as const) {
    const mutatedLedger = structuredClone(frozenLedger) as { rows: Array<any> };
    const targetLedgerRow = mutatedLedger.rows.find(r => r.id === ledgerId)!;
    const originalNotes = targetLedgerRow.notes;
    targetLedgerRow.notes = originalNotes.replace(fromSnippet, toSnippet);
    assert.notEqual(targetLedgerRow.notes, originalNotes, ledgerId);
    assert.throws(
      () => validateHub614ExpectedMatrix(frozenReviews, mutatedLedger, fixtureToday),
      new RegExp(`${escapeRegExp(ledgerId)} ledger notes`),
    );
  }

  // Review 225-14 F04, PPX-72 N02, and PPX-106 F03: DOM value, visible label, label semantics, unique evidence, and enclosing section binding.
  const flash = structuredClone(frozenReviews.find(row => row.id === 'mistral-5-flash')!);
  const flashHtml = readFileSync(new URL('../dist/models/mistral-5-flash/index.html', import.meta.url), 'utf8');
  assert.throws(
    () => validateBuiltModelPageDom(flash, flashHtml.replace('$0.21 per 1M tokens', '$0.084 per 1M tokens')),
    /primary rendered value mismatch/,
  );
  // N02: contradictory sibling, nested element, and bare text inside value cell.
  assert.throws(
    () => validateBuiltModelPageDom(
      flash,
      flashHtml.replace(
        '<span data-model-value>$0.21 per 1M tokens</span>',
        '<span data-model-value>$0.21 per 1M tokens</span><strong> $9.99 per 1M tokens</strong>',
      ),
    ),
    /unexpected child element <strong>/,
  );
  assert.throws(
    () => validateBuiltModelPageDom(
      flash,
      flashHtml.replace(
        '<span data-model-value>$0.21 per 1M tokens</span>',
        '<span data-model-value>$0.21 per 1M tokens<strong> $9.99 per 1M tokens</strong></span>',
      ),
    ),
    /nested element inside \[data-model-value\] is forbidden/,
  );
  assert.throws(
    () => validateBuiltModelPageDom(
      flash,
      flashHtml.replace(
        '<span data-model-value>$0.21 per 1M tokens</span>',
        '<span data-model-value>$0.21 per 1M tokens</span> $9.99 per 1M tokens',
      ),
    ),
    /unexpected direct text outside \[data-model-value\]/,
  );

  // PPX-106 F03(a): swapping visible Input and Output labels while preserving data-model-field and values must fail.
  const swappedLabelsHtml = flashHtml
    .replace(/(<tr[^>]*data-model-field="inputPrice"[^>]*>\s*<th[^>]*>)Input(<\/th>)/, '$1Output$2')
    .replace(/(<tr[^>]*data-model-field="outputPrice"[^>]*>\s*<th[^>]*>)Output(<\/th>)/, '$1Input$2');
  assert.notEqual(swappedLabelsHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, swappedLabelsHtml),
    /DOM \[inputPrice\]: visible label mismatch/,
  );

  // PPX-106 F03(b): degrading label-element semantics (<th scope="row"> -> <th> without scope or <td>, or <dt> -> <span>) must fail.
  const unscopedThHtml = flashHtml.replace(
    /(<tr[^>]*data-model-field="inputPrice"[^>]*>\s*<th)\s+scope="row"/,
    '$1',
  );
  assert.notEqual(unscopedThHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, unscopedThHtml),
    /DOM \[inputPrice\]: rate <th> must carry scope="row"/,
  );
  const nonDtSpecLabelHtml = flashHtml.replace(
    /(<div[^>]*data-model-field="name"[^>]*>\s*)<dt([^>]*)>Model name<\/dt>/,
    '$1<span$2>Model name</span>',
  );
  assert.notEqual(nonDtSpecLabelHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, nonDtSpecLabelHtml),
    /DOM \[name\]: specification label must be a <dt>/,
  );

  // PPX-106 F03(c): contradictory or duplicate source links inside group evidence, inline evidence, or inheriting rows must fail.
  const duplicateGroupLinkHtml = flashHtml.replace(
    'data-pricing-source>',
    'data-pricing-source><a href="https://evil.example/fake-pricing">Contradictory source</a> ',
  );
  assert.notEqual(duplicateGroupLinkHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, duplicateGroupLinkHtml),
    /\[data-pricing-source\]: evidence container must hold exactly \[<a>, <time>\]|expected exactly one <a> link/,
  );

  const duplicateInlineLinkHtml = flashHtml.replace(
    'data-model-inline-source>',
    'data-model-inline-source><a href="https://docs.mistral.ai/models/other">Duplicate</a> ',
  );
  assert.notEqual(duplicateInlineLinkHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, duplicateInlineLinkHtml),
    /inline source: evidence container must hold exactly \[<a>, <time>\]|expected exactly one <a> link/,
  );

  const linkInsideReasonHtml = flashHtml.replace(
    'data-model-reason>',
    'data-model-reason><a href="https://evil.example/override">Override</a> ',
  );
  assert.notEqual(linkInsideReasonHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, linkInsideReasonHtml),
    /nested element inside \[data-model-reason\] is forbidden/,
  );

  // PPX-106 F03(d): moving [data-pricing-source] out of <section aria-labelledby="model-pricing"> (either into Specifications or outside Pricing) must fail.
  const pricingSourceTag = flashHtml.match(/<p[^>]*data-pricing-source[^>]*>[\s\S]*?<\/p>/)![0];
  const misplacedIntoSpecsHtml = flashHtml
    .replace(pricingSourceTag, '')
    .replace(/(<p[^>]*data-spec-source[^>]*>)/, `${pricingSourceTag}$1`);
  assert.notEqual(misplacedIntoSpecsHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, misplacedIntoSpecsHtml),
    /Specifications section must contain only|\[data-pricing-source\] must be a direct child of <section aria-labelledby="model-pricing">/,
  );
  const detachedOutsidePricingHtml = flashHtml
    .replace(pricingSourceTag, '<p class="mt-2 text-sm">Placeholder</p>')
    .replace('</section></section>', `</section>${pricingSourceTag}</section>`);
  assert.notEqual(detachedOutsidePricingHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, detachedOutsidePricingHtml),
    /\[data-pricing-source\] must be a direct child of <section aria-labelledby="model-pricing">/,
  );

  // PPX-106 F03(e): duplicate link or altered text in Gemini Helium Availability surface must fail.
  const helium = structuredClone(frozenReviews.find(row => row.id === 'gemini-helium')!);
  const heliumHtml = readFileSync(new URL('../dist/models/gemini-helium/index.html', import.meta.url), 'utf8');
  const corruptedAvailabilityHtml = heliumHtml.replace(
    '65,536 default output tokens per request',
    '655,360 default output tokens per request',
  );
  assert.notEqual(corruptedAvailabilityHtml, heliumHtml);
  assert.throws(
    () => validateBuiltModelPageDom(helium, corruptedAvailabilityHtml),
    /rendered availability text mismatch/,
  );
  const extraAvailabilityLinkHtml = heliumHtml.replace(
    /(<div[^>]*data-model-surface="Gemini API"[^>]*>[\s\S]*?<dd>)/,
    '$1<a href="https://evil.example/fake">Contradictory</a> ',
  );
  assert.notEqual(extraAvailabilityLinkHtml, heliumHtml);
  assert.throws(
    () => validateBuiltModelPageDom(helium, extraAvailabilityLinkHtml),
    /availability\[0\] \(Gemini API\): unexpected child elements inside <dd>/,
  );

  const swappedSourceFlash = structuredClone(flash);
  swappedSourceFlash.fields.released.sourceUrl = 'https://docs.mistral.ai/models/pricing';
  assert.throws(
    () => validateBuiltModelPageDom(swappedSourceFlash, flashHtml),
    /inline source: <a href> mismatch/,
  );

  // PPX-106 F03(f): untagged extra row inside Pricing <tbody> without data-model-field must fail.
  const untaggedPricingRowHtml = flashHtml.replace(
    '<tbody class="divide-y divide-(--color-border)">',
    '<tbody class="divide-y divide-(--color-border)"><tr><th scope="row">Promo</th><td>$0.01 per 1M tokens</td></tr>',
  );
  assert.notEqual(untaggedPricingRowHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, untaggedPricingRowHtml),
    /Pricing <tbody> rows must match review rate fields 1-for-1/,
  );

  // PPX-106 re-review F03(g): nested contradictory <a> inside Availability <time>, Availability <a>, or group/inline <time> must fail.
  const nestedLinkInAvailabilityTimeHtml = heliumHtml.replace(
    /(<div[^>]*data-model-surface="Gemini API"[^>]*>[\s\S]*?)<time datetime="2026-12-25">2026-12-25<\/time>/,
    '$1<time datetime="2026-12-25"><a href="https://example.invalid/contradictory-source">2026-12-25</a></time>',
  );
  assert.notEqual(nestedLinkInAvailabilityTimeHtml, heliumHtml);
  assert.throws(
    () => validateBuiltModelPageDom(helium, nestedLinkInAvailabilityTimeHtml),
    /availability\[0\] \(Gemini API\): nested elements inside headline <time> are forbidden/,
  );

  const nestedElementInAvailabilityLinkHtml = heliumHtml.replace(
    /(<div[^>]*data-model-surface="Gemini API"[^>]*>[\s\S]*?)<a href="https:\/\/ai\.google\.dev\/gemini-api\/docs\/models\/gemini-helium">Source<\/a>/,
    '$1<a href="https://ai.google.dev/gemini-api/docs/models/gemini-helium"><span>Source</span></a>',
  );
  assert.notEqual(nestedElementInAvailabilityLinkHtml, heliumHtml);
  assert.throws(
    () => validateBuiltModelPageDom(helium, nestedElementInAvailabilityLinkHtml),
    /availability\[0\] \(Gemini API\): nested elements inside headline <a> are forbidden/,
  );

  const nestedLinkInPricingSourceTimeHtml = flashHtml.replace(
    /(<p[^>]*data-pricing-source[^>]*>[\s\S]*?)<time datetime="2026-12-25">2026-12-25<\/time>/,
    '$1<time datetime="2026-12-25"><a href="https://example.invalid/contradictory-source">2026-12-25</a></time>',
  );
  assert.notEqual(nestedLinkInPricingSourceTimeHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, nestedLinkInPricingSourceTimeHtml),
    /\[data-pricing-source\]: nested elements inside <time> are forbidden/,
  );

  // PPX-106 re-review N01: unaccounted Pricing <tfoot>, <caption>, extra <thead> row, or unaccounted outer <section> element must fail.
  const pricingTfootHtml = flashHtml.replace(
    '</tbody></table>',
    '</tbody><tfoot><tr><th scope="row">Input</th><td>$9.99 per 1M tokens</td></tr></tfoot></table>',
  );
  assert.notEqual(pricingTfootHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, pricingTfootHtml),
    /Pricing <table> must contain only \[<thead\>, <tbody\>\] without <tfoot\>, <caption\>, or extra sections/,
  );

  const pricingCaptionHtml = flashHtml.replace(
    '<thead class="border-b border-(--color-border)">',
    '<caption>Input: $9.99 per 1M tokens</caption><thead class="border-b border-(--color-border)">',
  );
  assert.notEqual(pricingCaptionHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, pricingCaptionHtml),
    /Pricing <table> must contain only \[<thead\>, <tbody\>\] without <tfoot\>, <caption\>, or extra sections/,
  );

  const extraPricingTheadRowHtml = flashHtml.replace(
    '</thead>',
    '<tr><th scope="row">Input</th><td>$9.99 per 1M tokens</td></tr></thead>',
  );
  assert.notEqual(extraPricingTheadRowHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, extraPricingTheadRowHtml),
    /Pricing <thead> must contain exactly one <tr>/,
  );

  const strayOuterParagraphHtml = flashHtml.replace(
    '<p class="mb-4">Vendor-confirmed model.</p>',
    '<p class="mb-4">Vendor-confirmed model.</p><p class="mb-4">Input: $9.99 per 1M tokens</p>',
  );
  assert.notEqual(strayOuterParagraphHtml, flashHtml);
  assert.throws(
    () => validateBuiltModelPageDom(flash, strayOuterParagraphHtml),
    /outer model <section> children must match expected structure without unaccounted elements/,
  );

  // Review 225-14 F05, PPX-72 N03, and PPX-106 F04: directory validator counterexamples against deterministic fixture (immune to future empty-release transitions).
  const requiredModels: ReadonlyArray<DirectoryModelSpec> = [
    { id: 'claude-opus-5.6', name: 'Claude Opus 5.6', apiId: 'claude-opus-5-6' },
    { id: 'claude-sonnet-5.6', name: 'Claude Sonnet 5.6', apiId: 'claude-sonnet-5-6' },
    { id: 'gemini-helium', name: 'Gemini Helium', apiId: 'gemini-helium' },
    { id: 'mistral-5-flash', name: 'Mistral 5 Flash', apiId: 'mistral-5-flash' },
    { id: 'mistral-5-nano', name: 'Mistral 5 Nano', apiId: 'mistral-5-nano' },
  ];
  const indexHtml = buildModelsDirectoryHtmlFixture(requiredModels, true);

  const leakedIndex = indexHtml.replace(
    '<h2 id="tracked-releases-title">Recent model releases</h2>',
    '<h2 id="tracked-releases-title">Recent model releases</h2><ul><li><a href="/models/claude-sonnet-5.6/">Claude Sonnet 5.6</a> <em>Awaiting official source</em></li></ul>',
  );
  assert.throws(
    () => validateBuiltModelsDirectoryDom(leakedIndex, requiredModels, outOfScopeDecemberModels),
    /claude-sonnet-5\.6 leaked into Recent model releases/,
  );
  const textOnlyTrackedLeak = indexHtml.replace(
    '<h2 id="tracked-releases-title">Recent model releases</h2>',
    '<h2 id="tracked-releases-title">Recent model releases</h2><ul><li>Claude Sonnet 5.6 · Anthropic · Awaiting official source</li></ul>',
  );
  assert.throws(
    () => validateBuiltModelsDirectoryDom(textOnlyTrackedLeak, requiredModels, outOfScopeDecemberModels),
    /claude-sonnet-5\.6 leaked into Recent model releases/,
  );

  const renamedTableBodyHtml = indexHtml.replace(
    'id="model-directory-body">',
    'id="model-directory-results"><tr data-model-row><td><a href="/models/mistral-5-flash/">Mistral 5 Flash</a></td></tr>',
  );
  assert.throws(
    () => validateBuiltModelsDirectoryDom(renamedTableBodyHtml, requiredModels, outOfScopeDecemberModels),
    /missing \[id="model-directory-body"\]/,
  );

  const textOnlyTableAwaitHtml = indexHtml.replace(
    'id="model-directory-body">',
    'id="model-directory-body"><tr data-model-row><td>Mistral 5 Flash</td><td>Awaiting official source</td></tr>',
  );
  assert.throws(
    () => validateBuiltModelsDirectoryDom(textOnlyTableAwaitHtml, requiredModels, outOfScopeDecemberModels),
    /Awaiting official source|mistral-5-flash leaked/,
  );
  const textOnlyTablePlainHtml = indexHtml.replace(
    'id="model-directory-body">',
    'id="model-directory-body"><tr data-model-row><td>Mistral 5 Flash</td><td>Mistral</td></tr>',
  );
  assert.throws(
    () => validateBuiltModelsDirectoryDom(textOnlyTablePlainHtml, requiredModels, outOfScopeDecemberModels),
    /mistral-5-flash leaked duplicate or unreviewed row into #model-directory-body/,
  );

  const renamedTrackedAttrHtml = indexHtml
    .replace('aria-labelledby="tracked-releases-title"', 'aria-labelledby="recent-releases-title"')
    .replace('id="tracked-releases-title"', 'id="recent-releases-title"');
  assert.throws(
    () => validateBuiltModelsDirectoryDom(renamedTrackedAttrHtml, requiredModels, outOfScopeDecemberModels, { expectTrackedReleasesSection: true }),
    /missing \[aria-labelledby="tracked-releases-title"\]/,
  );
  assert.throws(
    () => validateBuiltModelsDirectoryDom(renamedTrackedAttrHtml, requiredModels, outOfScopeDecemberModels, { expectTrackedReleasesSection: false }),
    /expected 2 \.desk-section containers/,
  );
  const renamedTrackedNoDeskClassHtml = indexHtml
    .replace('class="desk-section" aria-labelledby="tracked-releases-title"', 'aria-labelledby="recent-releases-title"')
    .replace('id="tracked-releases-title"', 'id="recent-releases-title"');
  assert.throws(
    () => validateBuiltModelsDirectoryDom(renamedTrackedNoDeskClassHtml, requiredModels, outOfScopeDecemberModels, { expectTrackedReleasesSection: false }),
    /Recent model releases heading rendered without \[aria-labelledby="tracked-releases-title"\]/,
  );

  const directoryTfootHtml = indexHtml.replace(
    '</tbody></table>',
    '</tbody><tfoot><tr><td>Mistral 5 Flash</td><td>$9.99 per 1M tokens</td></tr></tfoot></table>',
  );
  assert.notEqual(directoryTfootHtml, indexHtml);
  assert.throws(
    () => validateBuiltModelsDirectoryDom(directoryTfootHtml, requiredModels, outOfScopeDecemberModels),
    /#model-directory-table must contain only \[<thead>, <tbody>\]/,
  );

  const withoutTrackedSectionHtml = indexHtml.replace(
    /<section[^>]*aria-labelledby="tracked-releases-title"[^>]*>[\s\S]*?<\/section>/,
    '',
  );
  validateBuiltModelsDirectoryDom(withoutTrackedSectionHtml, requiredModels, outOfScopeDecemberModels, {
    expectTrackedReleasesSection: false,
  });
  assert.throws(
    () => validateBuiltModelsDirectoryDom(withoutTrackedSectionHtml, requiredModels, outOfScopeDecemberModels, { expectTrackedReleasesSection: true }),
    /expected 3 \.desk-section containers|missing \[aria-labelledby="tracked-releases-title"\]/,
  );

  // Re-review PPX-72 N04 & PPX-106 F05: same-day future timestamp and rollover date against frozen 2026-12-25 ledger fixture.
  const futureSameDayLedger = { ...structuredClone(frozenLedger), generated_at: '2026-12-25T23:59:59Z' };
  const futureSameDayHtml = buildPricesCoverageHtmlFixture('2026-12-25T23:59:59Z');
  assert.throws(
    () => validatePriceSnapshotChronology(futureSameDayLedger, futureSameDayHtml, fixtureNowMs),
    /in the future/,
  );
  const feb31Ledger = { ...structuredClone(frozenLedger), generated_at: '2026-02-31T12:00:00Z' };
  const feb31Html = buildPricesCoverageHtmlFixture('2026-02-31T12:00:00Z');
  assert.throws(
    () => validatePriceSnapshotChronology(feb31Ledger, feb31Html, fixtureNowMs),
    /invalid calendar date/,
  );
});
