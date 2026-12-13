import type {
  CatalogItem,
  CatalogRelease,
  ItemStatus,
  PendingChangeEntry,
  PendingDiffSummary,
} from "../shared/catalog";

export interface CatalogItemRow {
  id: number;
  locale: string;
  name: string;
  name_lower: string;
  category: string;
  unit: string;
  synonyms_json: string;
  status: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

export interface CatalogReleaseRow {
  id: number;
  locale: string;
  version: number;
  schema_version: number;
  item_count: number;
  synonym_count: number;
  raw_bytes: number;
  gzip_bytes: number;
  sha256: string;
  r2_key: string;
  release_notes: string | null;
  published_by: string;
  published_at: string;
  is_live: number;
}

export interface AuditLogRow {
  id: number;
  locale: string;
  item_id: number | null;
  action: string;
  before_json: string | null;
  after_json: string | null;
  actor_email: string;
  created_at: string;
}

export function parseSynonymsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((s): s is string => typeof s === "string")
      : [];
  } catch {
    return [];
  }
}

export function mapItemRow(row: CatalogItemRow): CatalogItem {
  return {
    id: row.id,
    locale: row.locale,
    name: row.name,
    category: row.category,
    unit: row.unit,
    synonyms: parseSynonymsJson(row.synonyms_json),
    status: (row.status === "archived" ? "archived" : "active") as ItemStatus,
    notes: row.notes || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

export function mapReleaseRow(
  row: CatalogReleaseRow,
  cdnBaseUrl: string
): CatalogRelease {
  const base = cdnBaseUrl.replace(/\/+$/, "");
  return {
    id: row.id,
    locale: row.locale,
    version: row.version,
    schemaVersion: row.schema_version,
    itemCount: row.item_count,
    synonymCount: row.synonym_count,
    rawBytes: row.raw_bytes,
    gzipBytes: row.gzip_bytes,
    sha256: row.sha256,
    r2Key: row.r2_key,
    publicUrl: `${base}/${row.r2_key}`,
    releaseNotes: row.release_notes || "",
    publishedBy: row.published_by,
    publishedAt: row.published_at,
    isLive: row.is_live === 1,
  };
}

export function getCdnPublicBaseUrl(env: Env): string {
  return (env.CDN_PUBLIC_BASE_URL || "https://cdn.efflorescelabs.com").replace(
    /\/+$/,
    ""
  );
}

export async function loadAllActiveItems(
  db: D1Database,
  locale: string
): Promise<CatalogItem[]> {
  const res = await db
    .prepare(
      `SELECT id, locale, name, name_lower, category, unit, synonyms_json, status, notes, created_at, updated_at, updated_by
       FROM catalog_items
       WHERE locale = ? AND status = 'active'
       ORDER BY category ASC, name_lower ASC`
    )
    .bind(locale)
    .all<CatalogItemRow>();

  return (res.results || []).map(mapItemRow);
}

export async function getItemById(
  db: D1Database,
  id: number
): Promise<CatalogItem | null> {
  const row = await db
    .prepare(
      `SELECT id, locale, name, name_lower, category, unit, synonyms_json, status, notes, created_at, updated_at, updated_by
       FROM catalog_items
       WHERE id = ?`
    )
    .bind(id)
    .first<CatalogItemRow>();

  return row ? mapItemRow(row) : null;
}

export async function logAuditEvent(
  db: D1Database,
  params: {
    locale: string;
    itemId: number | null;
    action: "create" | "update" | "archive" | "restore" | "publish" | "rollback";
    before: unknown | null;
    after: unknown | null;
    actorEmail: string;
  }
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO catalog_audit_log (locale, item_id, action, before_json, after_json, actor_email)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(
      params.locale,
      params.itemId,
      params.action,
      params.before !== null ? JSON.stringify(params.before) : null,
      params.after !== null ? JSON.stringify(params.after) : null,
      params.actorEmail
    )
    .run();
}

export async function getLiveRelease(
  db: D1Database,
  locale: string,
  cdnBaseUrl: string
): Promise<CatalogRelease | null> {
  const row = await db
    .prepare(
      `SELECT id, locale, version, schema_version, item_count, synonym_count, raw_bytes, gzip_bytes, sha256, r2_key, release_notes, published_by, published_at, is_live
       FROM catalog_releases
       WHERE locale = ? AND is_live = 1
       ORDER BY version DESC
       LIMIT 1`
    )
    .bind(locale)
    .first<CatalogReleaseRow>();

  return row ? mapReleaseRow(row, cdnBaseUrl) : null;
}

export async function getPendingDiffSummary(
  db: D1Database,
  locale: string
): Promise<PendingDiffSummary> {
  const latestPublishLog = await db
    .prepare(
      `SELECT id FROM catalog_audit_log
       WHERE locale = ? AND action IN ('publish', 'rollback')
       ORDER BY id DESC
       LIMIT 1`
    )
    .bind(locale)
    .first<{ id: number }>();

  const sinceLogId = latestPublishLog ? latestPublishLog.id : 0;

  const res = await db
    .prepare(
      `SELECT id, locale, item_id, action, before_json, after_json, actor_email, created_at
       FROM catalog_audit_log
       WHERE locale = ? AND id > ? AND action IN ('create', 'update', 'archive', 'restore')
       ORDER BY id DESC
       LIMIT 250`
    )
    .bind(locale, sinceLogId)
    .all<AuditLogRow>();

  const rows = res.results || [];
  let addedCount = 0;
  let modifiedCount = 0;
  let archivedCount = 0;
  let restoredCount = 0;

  const changes: PendingChangeEntry[] = rows.map((row) => {
    const before = safeParseJson<Partial<CatalogItem>>(row.before_json);
    const after = safeParseJson<Partial<CatalogItem>>(row.after_json);

    if (row.action === "create") addedCount++;
    else if (row.action === "update") modifiedCount++;
    else if (row.action === "archive") archivedCount++;
    else if (row.action === "restore") restoredCount++;

    const itemName =
      (after && typeof after.name === "string" && after.name) ||
      (before && typeof before.name === "string" && before.name) ||
      `Item #${row.item_id ?? "?"}`;

    return {
      itemId: row.item_id,
      action: row.action,
      itemName,
      before,
      after,
      actorEmail: row.actor_email,
      createdAt: row.created_at,
    };
  });

  return {
    totalChanges: changes.length,
    addedCount,
    modifiedCount,
    archivedCount,
    restoredCount,
    changes,
  };
}

function safeParseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}
