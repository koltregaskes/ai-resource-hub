-- D1 database: llatos-waitlist
-- waitlist_signups was created on 4 May 2026 and is reproduced here as it stands.
-- The Worker fills email, product_slug, source_page and qualitative_response only;
-- ip_country and user_agent are left empty on purpose.

CREATE TABLE IF NOT EXISTS waitlist_signups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  product_slug TEXT NOT NULL,
  source_page TEXT,
  qualitative_response TEXT,
  buttondown_synced_at TEXT,
  buttondown_error TEXT,
  ip_country TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (email, product_slug)
);
CREATE INDEX IF NOT EXISTS idx_waitlist_product ON waitlist_signups(product_slug, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_waitlist_unsynced ON waitlist_signups(buttondown_synced_at) WHERE buttondown_synced_at IS NULL;

-- Daily page-view totals. No visitor identifiers of any kind.
CREATE TABLE IF NOT EXISTS page_views (
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  ref TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, path, ref)
) WITHOUT ROWID;
