# Effloresce Labs Catalog CMS — Product & Technical Specification

> **Goal:** Provide a fast, beautiful, Zero-Trust web CMS at `https://catalog.efflorescelabs.com` to browse, audit, edit, and publish Listi's grocery item database live to `https://cdn.efflorescelabs.com` so the Listi mobile app (`full` flavor, Android & iOS) can update over the air while keeping a guaranteed local bundled baseline.

---

## 1. End-to-End Architecture (Option A: Dual-Domain Split)

```mermaid
flowchart LR
    Admin["Admin (Desktop / Mobile)"] -->|"HTTPS (catalog.efflorescelabs.com)"| CFA["Cloudflare Access (Zero-Trust)"]
    CFA -->|"Signed Cf-Access-Jwt-Assertion"| Worker["Cloudflare Worker (Hono /api/* + React 19 SPA)"]
    Worker <-->|"CRUD, Search, Audit, Diff"| D1["Cloudflare D1 (SQLite)"]
    Worker -->|"Publish: Validate -> Gzip -> SHA-256 -> Upload"| R2["Cloudflare R2 Bucket (effloresce-catalog-cdn)"]
    R2 -->|"Public Read-Only Custom Domain"| CDN["cdn.efflorescelabs.com/listi/v1/..."]
    App["Listi Mobile App (full flavor)\nAndroid & iOS/KMP"] -->|"GET manifest.json (If-None-Match)\nDownload & verify SHA-256"| CDN
```

### Why Option A?
* **Zero blast radius:** `catalog.efflorescelabs.com` is 100% behind Cloudflare Access + Worker JWT verification. No bypass rules needed on the admin host.
* **Zero-egress, edge-cached OTA:** `cdn.efflorescelabs.com` maps directly to the R2 bucket with immutable versioned objects (`Cache-Control: public, max-age=31536000, immutable`) and a short-TTL `manifest.json` (`Cache-Control: public, max-age=300` + `ETag`).
* **Offline & `minimal` flavor safe:** Listi continues shipping `app/src/main/assets/grocery_catalog_uk.json` as its offline baseline. `minimal` stays 100% air-gapped (no `INTERNET` permission); `full` updates asynchronously in the background.

---

## 2. Tech Stack (Mirrors `../application-dashboard`)
* **Backend:** Cloudflare Workers + Hono + TypeScript (`wrangler.jsonc`, `compatibility_flags: ["nodejs_compat"]`, `workers_dev: false`, observability logs & traces enabled).
* **Auth:** Cloudflare Zero Trust Access (`lucky-pond-a026.cloudflareaccess.com`) + `jose` JWKS middleware ported directly from `../application-dashboard/worker/auth.ts`.
* **Storage:** Cloudflare D1 (`CATALOG_DB` binding) + Cloudflare R2 (`CATALOG_CDN` binding).
* **Frontend:** React 19 + Vite + `@cloudflare/vite-plugin` + Tailwind CSS v4 + `lucide-react`.
* **Tests:** Vitest (`worker/__tests__/`) covering JWT auth, catalog validator/hygiene rules, aisle matcher, and publish pipeline.
* **CI/CD:** GitHub Actions (`.github/workflows/deploy.yml`) running `typecheck`, `test`, `build`, and `wrangler deploy` on `main`.

---

## 3. Cloudflare D1 Schema (`migrations/0001_init.sql`)

```sql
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
```

### Seed Script
Provide a CLI script (`scripts/seed-d1.ts` or SQL generator) that reads `seed/grocery_catalog_uk.json` and populates `catalog_items` cleanly (idempotent upsert) for both local Miniflare D1 and production D1.

---

## 4. R2 Object Layout & Mobile OTA Contract

### R2 Bucket (`effloresce-catalog-cdn` → `https://cdn.efflorescelabs.com`)
```text
listi/v1/manifest.json
listi/v1/uk/catalog-v1.json.gz
listi/v1/uk/catalog-v2.json.gz
```

### `listi/v1/manifest.json`
```json
{
  "schemaVersion": 1,
  "updatedAt": "2026-12-13T14:30:00Z",
  "locales": {
    "uk": {
      "version": 1,
      "url": "https://cdn.efflorescelabs.com/listi/v1/uk/catalog-v1.json.gz",
      "sha256": "<hex-sha256-of-uncompressed-json>",
      "itemCount": 7800,
      "gzipBytes": 97506,
      "publishedAt": "2026-12-13T14:30:00Z"
    }
  }
}
```

### Published Catalog Payload (`catalog-v<N>.json.gz` uncompressed)
Exact Listi schema—sorted deterministically by `(category, name)` for clean diffs:
```json
[
  {
    "name": "Acorn Squash",
    "category": "Produce",
    "unit": "pcs",
    "synonyms": ["acorn squashes"]
  }
]
```

### Mobile Client Contract (for Listi `full` flavor later)
1. Send `GET https://cdn.efflorescelabs.com/listi/v1/manifest.json` with `If-None-Match` (stored ETag).
2. If `304 Not Modified`, do nothing.
3. If `schemaVersion > SUPPORTED_SCHEMA_VERSION`, ignore update safely.
4. If `locales[userLocale].version > localCatalogVersion`:
   * Download `url`, gunzip, compute `sha256`, verify against manifest.
   * Parse JSON and verify `items.isNotEmpty()`.
   * Write atomically (`catalog_active.tmp` → rename to `catalog_active.json`), save `localCatalogVersion` + ETag, and reload `GroceryCatalogEngine`.
   * On any error, keep previous cached file or fall back to bundled `grocery_catalog_uk.json`.

---

## 5. Validation & Hygiene Engine (TypeScript Port)
Port the rules from [`seed/CATALOG_GUIDELINES.md`](../seed/CATALOG_GUIDELINES.md) and [`seed/catalog_lib_reference.py`](../seed/catalog_lib_reference.py) into `worker/validator.ts` (shared with frontend types):

### Blocking Errors (Prevent Publish)
1. **Invalid Category:** Must be one of the 13 allowed categories (including `Beer, Wine & Spirits`).
2. **Invalid Unit:** Must be one of the 27 allowed units.
3. **Duplicate Name:** Case-insensitive duplicate active item name within the same locale.
4. **Cross-Category Synonym Collision:** Same synonym string owned by two active items in different categories.
5. **Blocklisted Generic Synonym:** Single-word generic hijacker (e.g. `oil`, `sauce`, `milk`, `butter`, `tea`) from `GENERIC_SYNONYM_BLOCKLIST`.
6. **Empty/Too-Long Name:** Empty or > 48 chars.

### Advisory Warnings (Surfaced in Audit Queue, Non-Blocking)
1. **Suspicious Category/Unit Pairing:** e.g., `Produce` with `bottle`, `spray`, `tube`, `roll`, `tin`, `can`, `jar`; `Drinks` with `loaf`, `bunch`, `wedge`; `Bakery` with `bottle`, `spray`. (Immediately catches issues like `Acorn Squash` → `bottle`!)
2. **Same-Category Synonym Overlap:** Two items in the same category claiming the same synonym.
3. **Recipe-Noise Name:** Matches `is_noise_name` heuristics (digits/quantities, `"chopped"`, `"cubed"`, `" of "`, `" or "`).
4. **Missing Synonyms:** Item has `[]` synonyms (suggest auto-generating singular/plural).
5. **Non-ASCII Characters:** Flagged for quick review.

---

## 6. Worker API Routes (`/api/*` — All Protected by Cloudflare Access Middleware)

| Method & Path | Purpose |
| :--- | :--- |
| `GET /api/health` | Returns authenticated principal (`email`, `mode`), D1 item count, current live release version, and unpublished change count. |
| `GET /api/items` | Paginated search & filter (`q`, `category`, `unit`, `locale`, `status`, `sort`, `page`, `limit`). Matches name and synonyms. |
| `POST /api/items` | Create new item (runs item-level validation, logs to `catalog_audit_log`). |
| `PATCH /api/items/:id` | Update name, category, unit, synonyms, or notes (logs before/after to `catalog_audit_log`). |
| `DELETE /api/items/:id` | Soft-archive item (`status = 'archived'`, reversible). |
| `POST /api/items/bulk` | Bulk update category/unit or bulk archive selected IDs (huge timesaver for fixing audit clusters). |
| `GET /api/audit` | Runs the full validation & hygiene engine across all active items; returns grouped blocking errors + advisory warnings with direct item IDs. |
| `POST /api/match-test` | Runs Listi's exact matcher algorithm (`exact name → exact synonym → longest multi-word phrase → single-word token`) against the current D1 draft so you can test real shopping list inputs before publishing. |
| `GET /api/releases` | Lists release history + summary of unpublished changes since the current live release. |
| `POST /api/publish` | Runs full validation (aborts with `422` if blocking errors exist), compiles deterministic JSON, gzips, hashes SHA-256, writes `listi/v1/<locale>/catalog-v<N>.json.gz` and `listi/v1/manifest.json` to R2, records release in D1. |
| `POST /api/releases/:version/rollback` | Atomically repoints `manifest.json` in R2 to an existing immutable `catalog-v<version>.json.gz` and updates `is_live` in D1. |
| `GET /api/export/bundled` | Downloads the latest live (or current draft) uncompressed `grocery_catalog_uk.json` formatted identically to Listi's bundled asset for Play Store / App Store releases. |

---

## 7. Admin UI Screens (`catalog.efflorescelabs.com`)

1. **Header Bar (matches `pulse.efflorescelabs.com`):**
   * Brand identity (`Effloresce Catalog` + Listi badge), live version pill (`v1 · 7,800 items`), unpublished changes badge (`14 pending changes`), **Publish Live** CTA button, **Download Bundled JSON** button, and signed-in user badge.
2. **Inventory Browser & Inline Editor (Main Tab):**
   * Instant search bar (searches item name + synonyms) + Category & Unit filter pills + Category distribution summary strip.
   * Clean high-density table with inline Category/Unit dropdowns, expandable Synonym chip editor, quick "+ Add Item" modal, and multi-select bulk actions bar (e.g. "Change Unit to `pcs` for 12 selected items").
3. **Audit & Fix Queue Tab:**
   * Categorized cards for **Blocking Errors** (red) and **Advisory Warnings** (amber) — e.g. *"Suspicious Units in Produce (23)"*, *"Synonym Collisions (4)"*, *"Recipe-Noise Names (8)"*.
   * Inline one-click fix controls right inside the audit row (change unit/category, remove offending synonym, or archive) without leaving the queue.
4. **Aisle Matching Playground Tab:**
   * Paste a full shopping list (one item per line, e.g. `"2x semi skimmed milk"`, `"frozen peas"`, `"acorn squash"`) and see exactly which catalog entry, matched rule (`exact`, `synonym`, `phrase`, `token`), category, and unit Listi will resolve against your current draft.
5. **Diff, Publish & Releases Drawer/Tab:**
   * Shows every added, modified, and archived item since the last published release, validation gate status (green checkmark or blocking error list), optional release notes, **Publish Live** button, and release history table with one-click **Rollback**.

---

## 8. Cloudflare Production Setup Checklist
1. **Create D1 Database:**
   ```bash
   npx wrangler d1 create effloresce-catalog-db
   ```
   Copy `database_id` into `wrangler.jsonc`, then run migrations and seed.
2. **Create R2 Bucket & Public Custom Domain:**
   ```bash
   npx wrangler r2 bucket create effloresce-catalog-cdn
   ```
   In Cloudflare Dashboard → R2 → `effloresce-catalog-cdn` → Settings → Custom Domains → Connect `cdn.efflorescelabs.com`.
3. **Create Cloudflare Zero Trust Access Application:**
   * Self-hosted app on `catalog.efflorescelabs.com`
   * Policy: `Allow` → `Emails` → your email address
   * Team Domain: `lucky-pond-a026.cloudflareaccess.com` (in `wrangler.jsonc` `vars.CF_ACCESS_TEAM_DOMAIN`)
   * Copy Application Audience (`AUD`) Tag and set secret:
     ```bash
     npx wrangler secret put CF_ACCESS_AUD
     ```
4. **Deploy:**
   ```bash
   npm run deploy
   ```
   Cloudflare automatically provisions DNS & TLS for `catalog.efflorescelabs.com` via `"custom_domain": true` in `wrangler.jsonc`.

---

## 9. Phase 2 Roadmap (Future)
* **Multi-Locale Packs:** Seed `us_ca` and `au_nz` from Listi's expansion datasets and expose locale switcher in the CMS.
* **Listi Mobile OTA Integration:** Implement `CatalogSyncProvider` in Listi (`full` flavor Android & iOS/KMP; no-op in `minimal`).
* **User Suggestions Queue:** Optional endpoint on a public ingestion Worker to collect anonymized unknown items from `full` flavor users into a D1 moderation queue for one-click approval.
