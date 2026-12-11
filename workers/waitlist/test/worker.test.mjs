import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';

const SITE = 'https://theairesourcehub.com';
const schema = fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);
  return {
    raw: db,
    prepare(sql) {
      let args = [];
      const statement = {
        bind(...values) {
          args = values;
          return statement;
        },
        async first() {
          return db.prepare(sql).get(...args) ?? null;
        },
        async run() {
          const result = db.prepare(sql).run(...args);
          return { success: true, meta: { changes: Number(result.changes) } };
        },
      };
      return statement;
    },
  };
}

function post(path, body, { origin = SITE, agent = 'Mozilla/5.0 (Macintosh) Safari/605', type = 'application/json' } = {}) {
  const headers = { 'Content-Type': type, 'User-Agent': agent };
  if (origin) headers.Origin = origin;
  return new Request(`https://service.example${path}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const signup = (extra = {}) => ({ email: 'Reader@Example.com', product_slug: 'ai-operator-starter-pack', source_page: '/starter-pack/', ...extra });

test('a sign-up is stored once, lower-cased, with nothing about the visitor', async () => {
  const env = { DB: fakeD1() };
  const first = await worker.fetch(post('/waitlist', signup({ qualitative_response: '  It forgot\u0000 my files  ' })), env);
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { ok: true });
  assert.equal(first.headers.get('Access-Control-Allow-Origin'), SITE);

  const repeat = await worker.fetch(post('/waitlist', signup()), env);
  assert.deepEqual(await repeat.json(), { ok: true });

  const rows = env.DB.raw.prepare('SELECT * FROM waitlist_signups').all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, 'reader@example.com');
  assert.equal(rows[0].source_page, '/starter-pack/');
  assert.equal(rows[0].qualitative_response, 'It forgot my files');
  assert.equal(rows[0].ip_country, null);
  assert.equal(rows[0].user_agent, null);
});

test('bad sign-ups are refused with the codes the page understands', async () => {
  const env = { DB: fakeD1() };
  for (const email of ['', 'nope', 'a@b', 'a b@example.com', 'a@example..com', `${'x'.repeat(70)}@example.com`, '<script>@example.com']) {
    const response = await worker.fetch(post('/waitlist', signup({ email })), env);
    assert.equal(response.status, 400, email);
    assert.equal((await response.json()).error, 'invalid_email', email);
  }
  assert.equal((await worker.fetch(post('/waitlist', signup({ product_slug: 'something-else' })), env)).status, 400);
  assert.equal((await worker.fetch(post('/waitlist', 'not json'), env)).status, 400);
  assert.equal((await worker.fetch(post('/waitlist', '[1]'), env)).status, 400);
  assert.equal((await worker.fetch(post('/waitlist', signup({ qualitative_response: 'x'.repeat(5000) })), env)).status, 413);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM waitlist_signups').get().n, 0);
});

test('other websites, other methods and unknown paths are refused', async () => {
  const env = { DB: fakeD1() };
  assert.equal((await worker.fetch(post('/waitlist', signup(), { origin: 'https://evil.example' }), env)).status, 403);
  assert.equal((await worker.fetch(post('/waitlist', signup(), { origin: null }), env)).status, 403);
  assert.equal((await worker.fetch(post('/count', { p: '/' }, { origin: 'null' }), env)).status, 403);
  assert.equal((await worker.fetch(new Request('https://service.example/waitlist'), env)).status, 405);
  assert.equal((await worker.fetch(new Request('https://service.example/admin'), env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://service.example/'), env)).status, 200);
  const preflight = await worker.fetch(new Request('https://service.example/waitlist', { method: 'OPTIONS', headers: { Origin: SITE } }), env);
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Headers'), 'Content-Type');
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM waitlist_signups').get().n, 0);
});

test('the honeypot answers yes and stores nothing', async () => {
  const env = { DB: fakeD1() };
  const response = await worker.fetch(post('/waitlist', signup({ website: 'https://spam.example' })), env);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM waitlist_signups').get().n, 0);
});

test('limits: a per-visitor limiter and an hourly ceiling both stop sign-ups', async () => {
  const limited = { DB: fakeD1(), SIGNUP_LIMIT: { limit: async () => ({ success: false }) } };
  assert.equal((await worker.fetch(post('/waitlist', signup()), limited)).status, 429);

  const env = { DB: fakeD1() };
  const insert = env.DB.raw.prepare("INSERT INTO waitlist_signups (email, product_slug) VALUES (?, 'ai-operator-kit')");
  for (let i = 0; i < 300; i += 1) insert.run(`flood${i}@example.com`);
  const response = await worker.fetch(post('/waitlist', signup()), env);
  assert.equal(response.status, 429);
  assert.equal((await response.json()).error, 'busy');
});

test('page views are daily totals per page and referring site', async () => {
  const env = { DB: fakeD1() };
  const view = (p, r) => worker.fetch(post('/count', JSON.stringify({ p, r }), { type: 'text/plain;charset=UTF-8' }), env);
  for (const [p, r] of [['/', '(direct)'], ['/', '(direct)'], ['/starter-pack/', 'www.X.com'], ['/starter-pack/', 'x.com'], ['/compare/', '(internal)'], ['/compare/', 'https://bad/'], ['/compare/', 42]]) {
    assert.equal((await view(p, r)).status, 204);
  }
  const rows = env.DB.raw.prepare('SELECT path, ref, views FROM page_views ORDER BY path, ref').all().map((row) => ({ ...row }));
  assert.deepEqual(rows, [
    { path: '/', ref: '(direct)', views: 2 },
    { path: '/compare/', ref: '(direct)', views: 1 },
    { path: '/compare/', ref: '(internal)', views: 1 },
    { path: '/compare/', ref: '(other)', views: 1 },
    { path: '/starter-pack/', ref: 'x.com', views: 2 },
  ]);
  assert.match(env.DB.raw.prepare('SELECT day FROM page_views LIMIT 1').get().day, /^\d{4}-\d{2}-\d{2}$/);
});

test('robots, odd paths and oversized bodies are not counted', async () => {
  const env = { DB: fakeD1() };
  await worker.fetch(post('/count', { p: '/', r: '(direct)' }, { agent: 'Googlebot/2.1' }), env);
  await worker.fetch(post('/count', { p: '/?email=a@b.com' }), env);
  await worker.fetch(post('/count', { p: 'no-slash' }), env);
  await worker.fetch(post('/count', { p: `/${'a'.repeat(400)}` }), env);
  await worker.fetch(post('/count', 'not json'), env);
  await worker.fetch(post('/count', { p: '/', r: 'x'.repeat(6000) }), env);
  const limited = { DB: env.DB, COUNT_LIMIT: { limit: async () => ({ success: false }) } };
  assert.equal((await worker.fetch(post('/count', { p: '/' }), limited)).status, 204);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM page_views').get().n, 0);
});

test('a flood of made-up pages lands in one overflow row', async () => {
  const env = { DB: fakeD1() };
  const day = new Date().toISOString().slice(0, 10);
  const insert = env.DB.raw.prepare("INSERT INTO page_views (day, path, ref, views) VALUES (?, ?, '(direct)', 1)");
  for (let i = 0; i < 5000; i += 1) insert.run(day, `/made-up-${i}/`);
  await worker.fetch(post('/count', { p: '/another-new-one/', r: '(direct)' }), env);
  await worker.fetch(post('/count', { p: '/and-another/', r: '(direct)' }), env);
  await worker.fetch(post('/count', { p: '/made-up-7/', r: '(direct)' }), env);
  assert.equal(env.DB.raw.prepare("SELECT views FROM page_views WHERE path = '(over-limit)'").get().views, 2);
  assert.equal(env.DB.raw.prepare("SELECT views FROM page_views WHERE path = '/made-up-7/'").get().views, 2);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) AS n FROM page_views').get().n, 5001);
});
