# Effloresce Labs — Item Catalog CMS & OTA Publisher

Zero-Trust grocery item database CMS (`https://catalog.efflorescelabs.com`) and public read-only OTA catalog CDN (`https://cdn.efflorescelabs.com`) for **Listi** (Android & iOS/KMP), built on **Cloudflare Workers + Hono + D1 + R2 + React 19 + Vite + Tailwind CSS v4** (`$0/month`).

## Architecture & Spec
* Full product, database, API, R2 manifest, and Cloudflare setup specification: [`docs/SPEC.md`](docs/SPEC.md)
* Project rules and data contract: [`AGENTS.md`](AGENTS.md)
* Seed baseline data and hygiene rules from Listi: [`seed/`](seed/)

## Security Model (Option A — Dual Domain)
| Domain | Purpose | Access Control |
| :--- | :--- | :--- |
| `catalog.efflorescelabs.com` | Admin CMS UI + `/api/*` | Cloudflare Zero Trust Access + Worker JWT verification |
| `cdn.efflorescelabs.com` | Public OTA catalog snapshots (`listi/v1/...`) | Public read-only R2 custom domain (immutable versioned files + `manifest.json`) |

## Getting Started (Next Steps)
Open this directory in Antigravity and ask it to scaffold the project from [`docs/SPEC.md`](docs/SPEC.md), mirroring the structure of `../application-dashboard`.
