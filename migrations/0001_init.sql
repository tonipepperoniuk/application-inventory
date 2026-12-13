-- Working copy of all catalog items (supports multi-locale from day 1, seeded with 'uk')
CREATE TABLE IF NOT EXISTS catalog_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  locale TEXT NOT NULL DEFAULT 'uk',
  name TEXT NOT NULL,
  name_lower TEXT NOT NULL,
  category TEXT NOT NULL,
  unit TEXT NOT NULL,
  synonyms_json TEXT NOT NULL DEFAULT '[]', -- JSON array of lowercase strings
  status TEXT NOT NULL DEFAULT 'active',    -- 'active' | 'archived'
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT NOT NULL DEFAULT 'seed',
  UNIQUE(locale, name_lower)
);

CREATE INDEX IF NOT EXISTS idx_items_locale_status ON catalog_items(locale, status);
CREATE INDEX IF NOT EXISTS idx_items_locale_category ON catalog_items(locale, category);
CREATE INDEX IF NOT EXISTS idx_items_locale_unit ON catalog_items(locale, unit);

-- Immutable record of every published R2 snapshot
CREATE TABLE IF NOT EXISTS catalog_releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  locale TEXT NOT NULL DEFAULT 'uk',
  version INTEGER NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  item_count INTEGER NOT NULL,
  synonym_count INTEGER NOT NULL,
  raw_bytes INTEGER NOT NULL,
  gzip_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  release_notes TEXT DEFAULT '',
  published_by TEXT NOT NULL,
  published_at TEXT NOT NULL DEFAULT (datetime('now')),
  is_live INTEGER NOT NULL DEFAULT 0,
  UNIQUE(locale, version)
);

-- Edit audit trail (also powers the "Changes since last publish" diff view)
CREATE TABLE IF NOT EXISTS catalog_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  locale TEXT NOT NULL DEFAULT 'uk',
  item_id INTEGER,
  action TEXT NOT NULL,          -- 'create' | 'update' | 'archive' | 'restore' | 'publish' | 'rollback'
  before_json TEXT,
  after_json TEXT,
  actor_email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_locale_created ON catalog_audit_log(locale, created_at DESC);
