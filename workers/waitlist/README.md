# Sign-up and page-count Worker

One small Cloudflare Worker for the AI Resource Hub. It does two jobs and nothing else.

| Address | What it does |
| --- | --- |
| `POST /waitlist` | Adds an email address to a product waitlist. |
| `POST /count` | Adds one to today's total for a page and the site the reader came from. |

It is live at the address in `src/lib/site-services.ts`. It was switched on on 11 December 2026 with Kol's yes.

## What it stores

- **Waitlist:** email address, product name, the page signed up from, the optional answer, the date.
- **Page counts:** day, page path, referring site name (or `(direct)` / `(internal)`), a total.

It never stores IP addresses, cookies, browser strings or full referrer addresses. The `ip_country` and `user_agent` columns in the older table are left empty.

## Guard rails

- Only requests from the Hub's own pages are accepted in a browser.
- Per-visitor limits: 5 sign-ups and 60 page counts a minute.
- At most 300 sign-ups an hour in total.
- At most 5,000 different page-and-referrer rows a day; anything beyond that lands in one `(over-limit)` row so the total stays right.
- Robots are not counted. Readers who send Global Privacy Control or Do Not Track are never asked.

## Tests

```bash
node --test workers/waitlist/test/worker.test.mjs
```

The tests run the real Worker code against an in-memory database. No network, no deploy.

## Deploying

There are no secrets. The Worker needs one D1 binding named `DB` (database `llatos-waitlist`, schema in `schema.sql`) and the two rate limiters in `wrangler.toml`. Deploys change a public service, so they need Kol's yes each time.
