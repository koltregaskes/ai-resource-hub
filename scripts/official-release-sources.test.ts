import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { findOfficialRelease, isOfficialLabUrl, selectLabUpdates } from './lib/official-release-sources';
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
  assert.equal(findOfficialRelease(model, [{ ...launch, date: '2026-11-18' }]), null);
});

test('supports only the provider’s publishing namespace on shared hosts', () => {
  assert.equal(isOfficialLabUrl('alibaba', 'https://github.com/QwenLM/Qwen4'), true);
  assert.equal(isOfficialLabUrl('alibaba', 'https://github.com/QwenLM/Qwen4/issues/99'), false);
  assert.equal(isOfficialLabUrl('alibaba', 'https://huggingface.co/Qwen/Qwen4-35B-A3B'), true);
  assert.equal(isOfficialLabUrl('alibaba', 'https://huggingface.co/someone/Qwen4-35B-A3B'), false);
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
