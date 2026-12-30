import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { findOfficialRelease, isOfficialLabUrl, selectLabUpdates } from './lib/official-release-sources';
import { collectProviderReleaseFeeds, providerReleaseFeeds } from './lib/provider-release-feeds';
import { reviewedReleaseSources } from './lib/reviewed-release-sources';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/official-release-sources.json', import.meta.url), 'utf8'));
const { model, launch, unrelatedHeadlines } = fixture;

test('confirms an exact launch from its provider on the catalogue date', () => {
  assert.deepEqual(findOfficialRelease(model, [launch]), launch);
  const available = { ...launch, title: 'GPT‑6.2 Sol is now available' };
  assert.deepEqual(findOfficialRelease(model, [available]), available);
});

test('does not promote neighbouring names, plans, families or references', () => {
  for (const title of unrelatedHeadlines) {
    assert.equal(findOfficialRelease(model, [{ ...launch, title }]), null, title);
  }
  assert.equal(findOfficialRelease({
    ...model, id: 'gpt-6.2-sol-pro', name: 'GPT-6.2 Sol Pro',
  }, [launch]), null);
});

test('requires a dated launch on a first-party site', () => {
  for (const url of [
    'https://example.com/openai.com/gpt-6-2-sol',
    'https://openai.com.example.com/index/gpt-6-2-sol',
    'https://openai.com@example.com/index/gpt-6-2-sol',
    'http://openai.com/index/gpt-6-2-sol',
    'https://openai.com/',
    'https://community.openai.com/t/gpt-6-2-sol/',
    'https://docs.aws.amazon.com/model/gpt-6-2-sol',
  ]) {
    assert.equal(findOfficialRelease(model, [{ ...launch, url }]), null, url);
  }
  assert.equal(findOfficialRelease(model, [{ ...launch, date: '2026-11-19' }]), null);
  assert.equal(findOfficialRelease(model, [{ ...launch, date: '2026-11-15' }]), null);
});

test('supports only the provider’s publishing namespace on shared hosts', () => {
  assert.equal(isOfficialLabUrl('alibaba', 'https://github.com/QwenLM/Qwen4'), true);
  assert.equal(isOfficialLabUrl('alibaba', 'https://github.com/QwenLM/Qwen4/issues/99'), false);
  assert.equal(isOfficialLabUrl('alibaba', 'https://huggingface.co/Qwen/Qwen4-35B-A3B'), true);
  assert.equal(isOfficialLabUrl('alibaba', 'https://huggingface.co/someone/Qwen4-35B-A3B'), false);
});

test('retired AutoClaw archive links cannot return from cached lab updates', () => {
  const retired = [
    'GLM-5.4', 'fdbcf670-a0a2-4aed-8e9b-7f1ccca63027',
    'glm-5.3-flash', 'GLM-5.3-flashX-Legal', 'GLM-Legal',
  ].map(title => ({
    title, date: '2026-12-03', url: `https://autoclaw.z.ai/en/blog/model/${title}/`,
  }));
  const dated = [
    reviewedReleaseSources.get('glm-5.4')!,
    { title: 'GLM-5.3-Flash', date: '2026-08-26', url: 'https://docs.z.ai/release-notes/new-released#2026-08-26' },
  ];
  assert.deepEqual(selectLabUpdates('zhipu', [...retired, ...dated], '2026-12-29'), dated);
  assert.equal(providerReleaseFeeds.some(feed => feed.url === 'https://autoclaw.z.ai/en/blog/model/'), false);
  assert.equal(isOfficialLabUrl('zhipu', 'https://autoclaw.z.ai/en/blog/product/example'), true);
});

test('official updates retain dated notes and exclude social and future posts', () => {
  const first = { ...launch, url: 'https://developers.openai.com/changelog#november-17' };
  const next = { ...first, url: 'https://developers.openai.com/changelog?utm_source=feed#november-18', date: '2026-11-18' };
  assert.deepEqual(selectLabUpdates('openai', [
    first, first, next,
    { ...launch, url: 'https://x.com/OpenAI/status/111' },
    { ...launch, date: '2026-11-31' },
    { ...launch, date: '2026-11-19' },
  ], '2026-11-18'), [
    { ...next, url: 'https://developers.openai.com/changelog#november-18' }, first,
  ]);
});

test('reviewed joint launches only verify the named model IDs', () => {
  assert.equal(reviewedReleaseSources.get('gpt-6.2-sol')?.date, '2026-11-17');
  assert.equal(reviewedReleaseSources.has('gpt-6.2-astra-pro'), false);
  assert.equal(reviewedReleaseSources.has('gpt-6.2-sol-pro'), false);
});

test('a new official RSS announcement verifies a tracking model without a backfill row', async () => {
  const fresh = {
    id: 'gpt-example-next', name: 'GPT Example Next', provider_id: 'openai',
    released: '2026-12-05', status: 'tracking',
  };
  const url = 'https://openai.com/index/introducing-gpt-example-next/';
  const rss = `<?xml version="1.0"?>
    <rss version="2.0"><channel>
      <item>
        <title><![CDATA[Introducing GPT Example Next: Faster & simpler]]></title>
        <link>${url}</link>
        <pubDate>Sun, 06 Dec 2026 01:00:00 GMT</pubDate>
        <description>Article body never retained.</description>
      </item>
    </channel></rss>`;
  assert.equal(reviewedReleaseSources.has(fresh.id), false);
  const source = providerReleaseFeeds.find(feed => feed.provider === 'openai')!;
  const updates = await collectProviderReleaseFeeds('2026-12-06', [source], async (input, init) => {
    assert.equal(input, source.url);
    assert.equal(init?.redirect, 'error');
    return new Response(rss);
  });
  assert.deepEqual(findOfficialRelease(fresh, updates), {
    title: 'Introducing GPT Example Next: Faster & simpler', url, date: '2026-12-06',
  });
  assert.equal(findOfficialRelease({ ...fresh, released: '2026-12-07' }, updates)?.date, '2026-12-06');
  const exactDate = { ...updates[0], date: '2026-12-05' };
  assert.deepEqual(findOfficialRelease(fresh, [...updates, exactDate]), exactDate);
  assert.equal(findOfficialRelease({ ...fresh, name: 'GPT Example Next Pro', id: 'gpt-example-next-pro' }, updates), null);
});

test('an Atom update timestamp alone is not a publication date', async () => {
  const source = providerReleaseFeeds.find(feed => feed.url.endsWith('releases.atom'))!;
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry>
    <title>Introducing Qwen Example</title>
    <link rel="alternate" href="https://github.com/QwenLM/Qwen4/releases/tag/example"/>
    <updated>2026-12-06T01:00:00Z</updated>
  </entry></feed>`;
  const updates = await collectProviderReleaseFeeds('2026-12-06', [source], async () => new Response(atom));
  assert.equal(updates.length, 1);
  assert.equal(findOfficialRelease({
    id: 'qwen-example', name: 'Qwen Example', provider_id: 'alibaba', released: '2026-12-06',
  }, updates), null);
});

test('structured model changelogs preserve separate exact models on the same day', async () => {
  const source = providerReleaseFeeds.find(feed => feed.url.endsWith('/changelog/models.md'))!;
  const body = `# Model releases
<Update label="December 4, 2026">
  ### qwen-example

  Example description.

  ### qwen-example-pro

  Example Pro description.

  ### qwen-example-old retired
</Update>`;
  const updates = await collectProviderReleaseFeeds('2026-12-06', [source], async () => new Response(body));
  assert.deepEqual(updates.map(update => update.modelName), ['qwen-example', 'qwen-example-pro']);
  assert.equal(findOfficialRelease({
    id: 'qwen-example-pro', name: 'Qwen Example Pro', provider_id: 'alibaba', released: '2026-12-04',
  }, updates)?.modelName, 'qwen-example-pro');
});
