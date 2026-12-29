// A social handle printed beside a real person's name is a factual claim.
// Placeholder handles (the seeded "...aboroshii" values) must never be published.
import './lib/register-typescript.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const { getPeople, getYouTubeCreators } = await import('../src/db/pg-cache.ts');
const placeholder = /aboroshii/i;
const raw = name => JSON.parse(fs.readFileSync(new URL(`../data/pg-cache/${name}.json`, import.meta.url), 'utf8'));

test('the raw cache still holds placeholder handles (the guard has something to guard)', () => {
  assert.ok(raw('people').some(person => placeholder.test(person.twitter ?? '')));
});

test('no person is published with a placeholder X handle', () => {
  const bad = getPeople().filter(person => placeholder.test(person.twitter ?? '')).map(person => `${person.name} -> ${person.twitter}`);
  assert.deepEqual(bad, []);
});

test('no creator is published with a placeholder channel, channel link or X handle', () => {
  const bad = getYouTubeCreators()
    .filter(creator => [creator.youtube_handle, creator.youtube_url, creator.twitter].some(value => placeholder.test(value ?? '')))
    .map(creator => `${creator.name} -> ${[creator.youtube_handle, creator.youtube_url, creator.twitter].filter(Boolean).join(' | ')}`);
  assert.deepEqual(bad, []);
});

test('real handles are left alone', () => {
  const people = getPeople();
  const rawPeople = raw('people');
  const kept = rawPeople.filter(person => person.twitter && !placeholder.test(person.twitter));
  assert.ok(kept.length > 0);
  for (const person of kept) assert.equal(people.find(row => row.id === person.id)?.twitter, person.twitter, person.name);
});

test('the X accounts page drops entries whose handle is a placeholder', () => {
  const page = fs.readFileSync(new URL('../src/pages/twitter/index.astro', import.meta.url), 'utf8');
  assert.match(page, /seededAccounts\.filter\(account => !isPlaceholderHandle\(account\.handle\)\)/, 'the hard-coded account list is published unfiltered');
});
