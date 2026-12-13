import { gunzipSync, gzipSync } from "node:zlib";
import type { Context } from "hono";
import type {
  CatalogCategory,
  CatalogManifest,
  CatalogUnit,
  PublishedCatalogItem,
  ReleasesResponse,
} from "../../shared/catalog";
import type { AuthenticatedPrincipal } from "../auth";
import {
  getCdnPublicBaseUrl,
  getLiveRelease,
  getPendingDiffSummary,
  loadAllActiveItems,
  logAuditEvent,
  mapReleaseRow,
  type CatalogReleaseRow,
} from "../db";
import { runCatalogAudit } from "../validator";

type AppContext = Context<{
  Bindings: Env;
  Variables: { principal: AuthenticatedPrincipal };
}>;

const MANIFEST_KEY = "listi/v1/manifest.json";
const SCHEMA_VERSION = 1;

async function sha256Hex(data: Uint8Array): Promise<string> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function readExistingManifest(
  bucket: R2Bucket
): Promise<CatalogManifest | null> {
  const existing = await bucket.get(MANIFEST_KEY);
  if (!existing) return null;
  try {
    return (await existing.json()) as CatalogManifest;
  } catch {
    return null;
  }
}

export function buildPublishedPayload(
  items: Array<{
    name: string;
    category: string;
    unit: string;
    synonyms: string[];
  }>
): PublishedCatalogItem[] {
  return [...items]
    .sort((a, b) => {
      const catCmp = a.category.localeCompare(b.category);
      if (catCmp !== 0) return catCmp;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    })
    .map((item) => ({
      name: item.name,
      category: item.category as CatalogCategory,
      unit: item.unit as CatalogUnit,
      synonyms: item.synonyms,
    }));
}

export async function handleListReleases(c: AppContext): Promise<Response> {
  const url = new URL(c.req.url);
  const locale = (url.searchParams.get("locale") || "uk").trim().toLowerCase();
  const cdnBaseUrl = getCdnPublicBaseUrl(c.env);

  const [releasesRes, pendingDiff] = await Promise.all([
    c.env.CATALOG_DB.prepare(
      `SELECT id, locale, version, schema_version, item_count, synonym_count, raw_bytes, gzip_bytes, sha256, r2_key, release_notes, published_by, published_at, is_live
       FROM catalog_releases
       WHERE locale = ?
       ORDER BY version DESC`
    )
      .bind(locale)
      .all<CatalogReleaseRow>(),
    getPendingDiffSummary(c.env.CATALOG_DB, locale),
  ]);

  const releases = (releasesRes.results || []).map((row) =>
    mapReleaseRow(row, cdnBaseUrl)
  );
  const liveRelease = releases.find((r) => r.isLive) || null;

  const payload: ReleasesResponse = {
    locale,
    liveRelease,
    releases,
    pendingDiff,
  };

  return c.json(payload);
}

export async function handlePublishRelease(c: AppContext): Promise<Response> {
  const principal = c.get("principal");
  const body = await c.req
    .json<{ locale?: string; releaseNotes?: string }>()
    .catch(() => ({ locale: "uk", releaseNotes: "" }));

  const locale = (body.locale || "uk").trim().toLowerCase();
  const releaseNotes = (body.releaseNotes || "").trim();
  const cdnBaseUrl = getCdnPublicBaseUrl(c.env);

  const activeItems = await loadAllActiveItems(c.env.CATALOG_DB, locale);
  if (activeItems.length === 0) {
    return c.json(
      { error: "Cannot publish an empty catalog", locale },
      422
    );
  }

  // Gate: run full validation engine before touching R2
  const audit = runCatalogAudit(activeItems, locale);
  if (!audit.canPublish) {
    return c.json(
      {
        error: "Publish blocked by validation errors",
        blockingErrorCount: audit.blockingErrorCount,
        audit,
      },
      422
    );
  }

  const publishedItems = buildPublishedPayload(activeItems);
  const rawJson = JSON.stringify(publishedItems);
  const rawBytes = new TextEncoder().encode(rawJson);
  const sha256 = await sha256Hex(rawBytes);
  const gzipped = gzipSync(rawBytes, { level: 9 });
  const synonymCount = publishedItems.reduce(
    (sum, item) => sum + item.synonyms.length,
    0
  );

  // Determine next monotonically increasing version (never overwrite previous)
  const latestRow = await c.env.CATALOG_DB.prepare(
    `SELECT COALESCE(MAX(version), 0) as max_version FROM catalog_releases WHERE locale = ?`
  )
    .bind(locale)
    .first<{ max_version: number }>();

  const nextVersion = Number(latestRow?.max_version || 0) + 1;
  const r2Key = `listi/v${SCHEMA_VERSION}/${locale}/catalog-v${nextVersion}.json.gz`;
  const publishedAt = new Date().toISOString();

  // 1. Write immutable versioned gzipped catalog to R2
  await c.env.CATALOG_CDN.put(r2Key, gzipped, {
    httpMetadata: {
      contentType: "application/gzip",
      cacheControl: "public, max-age=31536000, immutable",
    },
    customMetadata: {
      locale,
      version: String(nextVersion),
      sha256,
      itemCount: String(publishedItems.length),
    },
  });

  // 2. Atomically update manifest.json in R2 (preserving other locales)
  const existingManifest = await readExistingManifest(c.env.CATALOG_CDN);
  const manifest: CatalogManifest = {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: publishedAt,
    locales: {
      ...(existingManifest?.locales || {}),
      [locale]: {
        version: nextVersion,
        url: `${cdnBaseUrl}/${r2Key}`,
        sha256,
        itemCount: publishedItems.length,
        gzipBytes: gzipped.byteLength,
        publishedAt,
      },
    },
  };

  await c.env.CATALOG_CDN.put(
    MANIFEST_KEY,
    JSON.stringify(manifest, null, 2),
    {
      httpMetadata: {
        contentType: "application/json; charset=utf-8",
        cacheControl: "public, max-age=300",
      },
    }
  );

  // 3. Record release in D1 and mark as live
  await c.env.CATALOG_DB.prepare(
    `UPDATE catalog_releases SET is_live = 0 WHERE locale = ?`
  )
    .bind(locale)
    .run();

  await c.env.CATALOG_DB.prepare(
    `INSERT INTO catalog_releases
      (locale, version, schema_version, item_count, synonym_count, raw_bytes, gzip_bytes, sha256, r2_key, release_notes, published_by, published_at, is_live)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  )
    .bind(
      locale,
      nextVersion,
      SCHEMA_VERSION,
      publishedItems.length,
      synonymCount,
      rawBytes.byteLength,
      gzipped.byteLength,
      sha256,
      r2Key,
      releaseNotes,
      principal.email,
      publishedAt
    )
    .run();

  const liveRelease = await getLiveRelease(c.env.CATALOG_DB, locale, cdnBaseUrl);

  await logAuditEvent(c.env.CATALOG_DB, {
    locale,
    itemId: null,
    action: "publish",
    before: null,
    after: {
      version: nextVersion,
      itemCount: publishedItems.length,
      sha256,
      r2Key,
      releaseNotes,
    },
    actorEmail: principal.email,
  });

  console.log(
    JSON.stringify({
      message: "Published catalog release to R2",
      locale,
      version: nextVersion,
      itemCount: publishedItems.length,
      gzipBytes: gzipped.byteLength,
      actor: principal.email,
    })
  );

  return c.json({
    ok: true,
    release: liveRelease,
    manifest,
  });
}

export async function handleRollbackRelease(c: AppContext): Promise<Response> {
  const principal = c.get("principal");
  const version = Number.parseInt(c.req.param("version") || "", 10);
  if (!Number.isFinite(version) || version <= 0) {
    return c.json({ error: "Invalid release version" }, 400);
  }

  const body = await c.req
    .json<{ locale?: string }>()
    .catch(() => ({ locale: "uk" }));
  const locale = (body.locale || "uk").trim().toLowerCase();
  const cdnBaseUrl = getCdnPublicBaseUrl(c.env);

  const targetRow = await c.env.CATALOG_DB.prepare(
    `SELECT id, locale, version, schema_version, item_count, synonym_count, raw_bytes, gzip_bytes, sha256, r2_key, release_notes, published_by, published_at, is_live
     FROM catalog_releases
     WHERE locale = ? AND version = ?`
  )
    .bind(locale, version)
    .first<CatalogReleaseRow>();

  if (!targetRow) {
    return c.json(
      { error: `Release v${version} not found for locale '${locale}'` },
      404
    );
  }

  // Verify the immutable R2 object still exists before repointing manifest.json
  const r2Head = await c.env.CATALOG_CDN.head(targetRow.r2_key);
  if (!r2Head) {
    return c.json(
      {
        error: "Immutable R2 artifact missing",
        detail: `Expected object '${targetRow.r2_key}' was not found in R2.`,
      },
      404
    );
  }

  const existingManifest = await readExistingManifest(c.env.CATALOG_CDN);
  const now = new Date().toISOString();
  const manifest: CatalogManifest = {
    schemaVersion: targetRow.schema_version,
    updatedAt: now,
    locales: {
      ...(existingManifest?.locales || {}),
      [locale]: {
        version: targetRow.version,
        url: `${cdnBaseUrl}/${targetRow.r2_key}`,
        sha256: targetRow.sha256,
        itemCount: targetRow.item_count,
        gzipBytes: targetRow.gzip_bytes,
        publishedAt: targetRow.published_at,
      },
    },
  };

  await c.env.CATALOG_CDN.put(
    MANIFEST_KEY,
    JSON.stringify(manifest, null, 2),
    {
      httpMetadata: {
        contentType: "application/json; charset=utf-8",
        cacheControl: "public, max-age=300",
      },
    }
  );

  await c.env.CATALOG_DB.prepare(
    `UPDATE catalog_releases SET is_live = 0 WHERE locale = ?`
  )
    .bind(locale)
    .run();

  await c.env.CATALOG_DB.prepare(
    `UPDATE catalog_releases SET is_live = 1 WHERE locale = ? AND version = ?`
  )
    .bind(locale, version)
    .run();

  const liveRelease = mapReleaseRow({ ...targetRow, is_live: 1 }, cdnBaseUrl);

  await logAuditEvent(c.env.CATALOG_DB, {
    locale,
    itemId: null,
    action: "rollback",
    before: null,
    after: {
      rolledBackToVersion: version,
      r2Key: targetRow.r2_key,
    },
    actorEmail: principal.email,
  });

  return c.json({
    ok: true,
    release: liveRelease,
    manifest,
  });
}

export async function handleExportBundled(c: AppContext): Promise<Response> {
  const url = new URL(c.req.url);
  const locale = (url.searchParams.get("locale") || "uk").trim().toLowerCase();
  const source = url.searchParams.get("source") || "live";
  const cdnBaseUrl = getCdnPublicBaseUrl(c.env);

  if (source === "live") {
    const liveRelease = await getLiveRelease(
      c.env.CATALOG_DB,
      locale,
      cdnBaseUrl
    );
    if (liveRelease) {
      const obj = await c.env.CATALOG_CDN.get(liveRelease.r2Key);
      if (obj) {
        const gzBuf = new Uint8Array(await obj.arrayBuffer());
        const uncompressed = gunzipSync(gzBuf);
        const parsed = JSON.parse(
          new TextDecoder().decode(uncompressed)
        ) as PublishedCatalogItem[];
        const formatted = `${JSON.stringify(parsed, null, 2)}\n`;
        return new Response(formatted, {
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="grocery_catalog_${locale}.json"`,
            "X-Catalog-Source": `live-v${liveRelease.version}`,
          },
        });
      }
    }
  }

  // Fallback or explicit ?source=draft: export current active D1 draft
  const activeItems = await loadAllActiveItems(c.env.CATALOG_DB, locale);
  const payload = buildPublishedPayload(activeItems);
  const formatted = `${JSON.stringify(payload, null, 2)}\n`;

  return new Response(formatted, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="grocery_catalog_${locale}.json"`,
      "X-Catalog-Source": "draft",
    },
  });
}
