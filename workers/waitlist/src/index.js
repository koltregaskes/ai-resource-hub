// AI Resource Hub: waitlist sign-ups and cookie-free page counts.
//
// One small Worker, one D1 database, no secrets and no third parties.
//   POST /waitlist  { email, product_slug, source_page?, qualitative_response? }
//   POST /count     { p: "/page/path/", r: "(direct)" | "(internal)" | "referring.host" }
//
// What it never stores: IP addresses, cookies, browser strings, full referrer URLs.
// Page counts are daily totals per page and per referring site name.

const SITE_ORIGIN = 'https://theairesourcehub.com';
const PRODUCTS = new Set(['ai-operator-starter-pack', 'ai-operator-kit']);
const EMAIL = /^[^\s@<>"',;:\\()[\]]{1,64}@[a-z0-9](?:[a-z0-9.-]{0,180}[a-z0-9])?\.[a-z]{2,24}$/i;
const PAGE_PATH = /^\/[A-Za-z0-9\-._~/%]{0,159}$/;
const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,78}[a-z0-9])?$/;
const BOT = /bot|crawl|spider|slurp|headless|preview|monitor|lighthouse|curl|wget|python|httpclient|http-client|scrap/i;
const MAX_BODY_BYTES = 4096;
const MAX_ANSWER_CHARS = 1000;
const MAX_SIGNUPS_PER_HOUR = 300;
const MAX_COUNT_ROWS_PER_DAY = 5000;
const OVERFLOW = '(over-limit)';

function headers(extra = {}) {
  return {
    'Access-Control-Allow-Origin': SITE_ORIGIN,
    Vary: 'Origin',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extra,
  };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: headers({ 'Content-Type': 'application/json; charset=utf-8' }),
  });
}

function empty(status = 204) {
  return new Response(null, { status, headers: headers() });
}

async function readBody(request) {
  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > MAX_BODY_BYTES) return null;
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return null;
  return text;
}

async function allowed(limiter, request) {
  if (!limiter) return true;
  const key = request.headers.get('CF-Connecting-IP') || 'unknown';
  try {
    const { success } = await limiter.limit({ key });
    return success;
  } catch {
    return true;
  }
}

function clean(value, max) {
  if (typeof value !== 'string') return null;
  // Drop control characters, keep new lines and tabs out too: this is a short note.
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max);
  return text || null;
}

async function waitlist(request, env) {
  if (!(await allowed(env.SIGNUP_LIMIT, request))) return json({ ok: false, error: 'slow_down' }, 429);

  const raw = await readBody(request);
  if (raw === null) return json({ ok: false, error: 'too_large' }, 413);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ ok: false, error: 'bad_request' }, 400);

  // Honeypot: a filled hidden field means a script, so pretend it worked and store nothing.
  if (body.website) return json({ ok: true });

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL.test(email) || email.includes('..')) return json({ ok: false, error: 'invalid_email' }, 400);
  if (!PRODUCTS.has(body.product_slug)) return json({ ok: false, error: 'bad_request' }, 400);

  const sourcePage = typeof body.source_page === 'string' && PAGE_PATH.test(body.source_page) ? body.source_page : null;
  const answer = clean(body.qualitative_response, MAX_ANSWER_CHARS);

  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM waitlist_signups WHERE created_at > datetime('now', '-1 hour')",
  ).first();
  if (recent && Number(recent.n) >= MAX_SIGNUPS_PER_HOUR) return json({ ok: false, error: 'busy' }, 429);

  // A repeat sign-up is ignored and answered the same way, so the form never reveals who is on the list.
  await env.DB.prepare(
    'INSERT OR IGNORE INTO waitlist_signups (email, product_slug, source_page, qualitative_response) VALUES (?, ?, ?, ?)',
  )
    .bind(email, body.product_slug, sourcePage, answer)
    .run();

  return json({ ok: true });
}

function referrerLabel(value) {
  if (value === '(direct)' || value === '(internal)') return value;
  if (typeof value !== 'string') return '(direct)';
  const host = value.toLowerCase().replace(/^www\./, '');
  return HOST.test(host) && host.includes('.') ? host : '(other)';
}

async function count(request, env) {
  if (BOT.test(request.headers.get('User-Agent') || '')) return empty();
  if (!(await allowed(env.COUNT_LIMIT, request))) return empty();

  const raw = await readBody(request);
  if (raw === null) return empty();
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return empty();
  }
  if (!body || typeof body.p !== 'string' || !PAGE_PATH.test(body.p)) return empty();

  const day = new Date().toISOString().slice(0, 10);
  const path = body.p.replace(/\/{2,}/g, '/');
  const ref = referrerLabel(body.r);

  const bump = 'UPDATE page_views SET views = views + 1 WHERE day = ? AND path = ? AND ref = ?';
  const add = `INSERT INTO page_views (day, path, ref, views) VALUES (?, ?, ?, 1)
    ON CONFLICT (day, path, ref) DO UPDATE SET views = views + 1`;

  const updated = await env.DB.prepare(bump).bind(day, path, ref).run();
  if (updated.meta && updated.meta.changes > 0) return empty();

  // A new page or referrer for today. Cap the number of distinct rows so a flood of
  // made-up paths cannot fill the database; the total is still kept in one overflow row.
  const rows = await env.DB.prepare('SELECT COUNT(*) AS n FROM page_views WHERE day = ?').bind(day).first();
  if (rows && Number(rows.n) >= MAX_COUNT_ROWS_PER_DAY) {
    await env.DB.prepare(add).bind(day, OVERFLOW, OVERFLOW).run();
  } else {
    await env.DB.prepare(add).bind(day, path, ref).run();
  }
  return empty();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const route = url.pathname.replace(/\/+$/, '') || '/';
    const known = route === '/waitlist' || route === '/count';

    if (request.method === 'OPTIONS' && known) {
      return new Response(null, {
        status: 204,
        headers: headers({
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '86400',
        }),
      });
    }

    if (route === '/' && request.method === 'GET') {
      return new Response('AI Resource Hub sign-up and page-count service.\n', {
        headers: headers({ 'Content-Type': 'text/plain; charset=utf-8' }),
      });
    }

    if (!known) return json({ ok: false, error: 'not_found' }, 404);
    if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
    // Browsers on other sites are refused. This is not a security boundary (a script can
    // send any Origin), which is why the limits above exist.
    if (request.headers.get('Origin') !== SITE_ORIGIN) return json({ ok: false, error: 'forbidden' }, 403);

    try {
      return route === '/waitlist' ? await waitlist(request, env) : await count(request, env);
    } catch {
      return route === '/waitlist' ? json({ ok: false, error: 'unavailable' }, 503) : empty();
    }
  },
};
