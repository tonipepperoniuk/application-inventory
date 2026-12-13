# Effloresce Labs Catalog CMS — Development Instructions & Guidelines

These instructions govern all development in `application-inventory`, the Zero-Trust grocery item database CMS and OTA publishing service for **Listi** (and future Effloresce Labs apps).

---

## 1. Operating Mode & Git Hygiene
* **Discuss & Plan First:** For architectural shifts, schema changes, or new UX flows, align before writing code.
* **Branching (CRITICAL):** Always use a dedicated feature branch (`feature/...`, `fix/...`) for development. Never push directly to `main`.
* **Reference Spec:** Read [`docs/SPEC.md`](docs/SPEC.md) before scaffolding or modifying APIs, D1 schemas, R2 formats, or UI workflows.

---

## 2. Tech Stack & Conventions (Matches `pulse.efflorescelabs.com`)
Mirror the proven stack and quality bar of `/Users/anthony/projects/application-dashboard`:
* **Runtime & Backend:** Cloudflare Workers + **Hono** + TypeScript (`wrangler.jsonc`, `workers_dev: false`, observability enabled).
* **Frontend:** **React 19** + **Vite** + **Tailwind CSS v4** + `lucide-react` (served via Workers Static Assets with `run_worker_first: ["/api/*"]`).
* **Data & Storage:**
  * **Cloudflare D1 (SQLite):** Working editable catalog (`catalog_items`), release snapshots metadata (`catalog_releases`), and edit audit log (`catalog_audit_log`).
  * **Cloudflare R2:** Immutable published gzipped JSON snapshots and `manifest.json` served publicly over a dedicated read-only custom domain.
* **Testing:** **Vitest** for Worker routes, Cloudflare Access JWT middleware, catalog validation/hygiene engine, and aisle-matching playground logic.

---

## 3. Option A Dual-Domain Security Model (NON-NEGOTIABLE)
* **Admin CMS (`catalog.efflorescelabs.com`):**
  * 100% protected by **Cloudflare Zero Trust Access** (Team Domain: `lucky-pond-a026.cloudflareaccess.com`).
  * Every `/api/*` route MUST verify `Cf-Access-Jwt-Assertion` (or `CF_Authorization` cookie) via `jose` against `${issuer}/cdn-cgi/access/certs` and `env.CF_ACCESS_AUD` (identical to `application-dashboard/worker/auth.ts`).
  * **Fail closed in production:** Missing `CF_ACCESS_TEAM_DOMAIN` or `CF_ACCESS_AUD` returns `503`; missing/invalid JWT returns `401`/`403`.
  * Local development bypasses JWT verification **only** when `ENVIRONMENT === "development"` in gitignored `.dev.vars`.
  * `"workers_dev": false` so no unprotected `*.workers.dev` endpoint is exposed.
* **Public OTA CDN (`cdn.efflorescelabs.com`):**
  * R2 custom domain serving **read-only, immutable** published artifacts (`listi/v1/manifest.json`, `listi/v1/uk/catalog-v<N>.json.gz`).
  * Never serve admin APIs or unvalidated draft D1 data from the public CDN domain.
* **Secrets Hygiene:** Never commit `.dev.vars` or real tokens/AUD tags. Store secrets exclusively via `wrangler secret put`.

---

## 4. Catalog Data Contract & Quality Bar
The published JSON consumed by Listi (Android + iOS/KMP) MUST strictly conform to the Listi schema:
```json
[
  {
    "name": "Chicken Thighs",
    "category": "Meat",
    "unit": "kg",
    "synonyms": ["chicken thigh", "bone-in chicken thighs"]
  }
]
```
* **Categories (13 exact values):** `Produce`, `Bakery`, `Dairy`, `Meat`, `Pantry`, `Breakfast`, `Snacks`, `Drinks`, `Beer, Wine & Spirits`, `Frozen`, `Household`, `Personal Care`, `Baby & Pet`.
* **Units (27 exact values):** `pcs`, `bottle`, `kg`, `pack`, `pot`, `box`, `loaf`, `can`, `bag`, `jar`, `tub`, `punnet`, `block`, `roll`, `carton`, `multipack`, `tube`, `bunch`, `wedge`, `bar`, `pouch`, `ball`, `spray`, `pair`, `tin`, `tray`, `sachet`.
* **Validation Before Publish:** Publishing to R2 MUST block on any hard error (duplicate names, unknown category/unit, cross-category synonym collision, blocklisted generic single-word synonym). See [`seed/CATALOG_GUIDELINES.md`](seed/CATALOG_GUIDELINES.md) and [`seed/catalog_lib_reference.py`](seed/catalog_lib_reference.py).
* **Immutability & Rollback:** Never overwrite a previously published versioned snapshot (`catalog-v<N>.json.gz`). Always write a new version number and atomically update `manifest.json` with `sha256` and `itemCount`.

---

## 5. UI & Design Language
* Match the refined polish of `pulse.efflorescelabs.com` while incorporating Listi's brand accents:
  * **Primary Sky Blue:** `#0284C7`
  * **Success / Published Green:** `#16A34A`
  * **Warning / Audit Amber:** `#D97706`
* Prioritize keyboard-friendly, high-speed editing (instant search, inline editing, synonym chip editor, one-click audit queue fixes, diff preview before publishing).
