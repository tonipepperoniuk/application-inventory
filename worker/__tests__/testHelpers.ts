import type { CatalogItemRow, CatalogReleaseRow, AuditLogRow } from "../db";

/**
 * Lightweight in-memory R2Bucket fake for Vitest integration tests.
 */
export class MemoryR2Bucket {
  readonly objects = new Map<
    string,
    {
      body: Uint8Array;
      httpMetadata?: R2HTTPMetadata;
      customMetadata?: Record<string, string>;
    }
  >();

  async put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream | Blob | null,
    options?: R2PutOptions
  ): Promise<R2Object> {
    let bytes: Uint8Array;
    if (typeof value === "string") {
      bytes = new TextEncoder().encode(value);
    } else if (value instanceof Uint8Array) {
      bytes = new Uint8Array(value);
    } else if (ArrayBuffer.isView(value)) {
      bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value);
    } else {
      bytes = new Uint8Array(0);
    }

    this.objects.set(key, {
      body: bytes,
      httpMetadata: options?.httpMetadata as R2HTTPMetadata | undefined,
      customMetadata: options?.customMetadata,
    });

    return { key, size: bytes.byteLength } as unknown as R2Object;
  }

  async head(key: string): Promise<R2Object | null> {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return {
      key,
      size: entry.body.byteLength,
      httpMetadata: entry.httpMetadata,
      customMetadata: entry.customMetadata,
    } as unknown as R2Object;
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const entry = this.objects.get(key);
    if (!entry) return null;
    return {
      key,
      size: entry.body.byteLength,
      httpMetadata: entry.httpMetadata,
      customMetadata: entry.customMetadata,
      async arrayBuffer() {
        return entry.body.buffer.slice(
          entry.body.byteOffset,
          entry.body.byteOffset + entry.body.byteLength
        );
      },
      async text() {
        return new TextDecoder().decode(entry.body);
      },
      async json<T>() {
        return JSON.parse(new TextDecoder().decode(entry.body)) as T;
      },
    } as unknown as R2ObjectBody;
  }
}

/**
 * Lightweight in-memory D1Database fake supporting the Worker's catalog SQL queries.
 */
export class MemoryD1Database {
  items: CatalogItemRow[] = [];
  releases: CatalogReleaseRow[] = [];
  auditLogs: AuditLogRow[] = [];
  private nextItemId = 1;
  private nextReleaseId = 1;
  private nextAuditId = 1;

  seedItem(input: {
    locale?: string;
    name: string;
    category: string;
    unit: string;
    synonyms: string[];
    status?: string;
  }): CatalogItemRow {
    const now = new Date().toISOString();
    const row: CatalogItemRow = {
      id: this.nextItemId++,
      locale: input.locale || "uk",
      name: input.name,
      name_lower: input.name.toLowerCase(),
      category: input.category,
      unit: input.unit,
      synonyms_json: JSON.stringify(input.synonyms),
      status: input.status || "active",
      notes: "",
      created_at: now,
      updated_at: now,
      updated_by: "seed",
    };
    this.items.push(row);
    return row;
  }

  prepare(sql: string) {
    const db = this;
    let bound: unknown[] = [];

    const stmt = {
      bind(...args: unknown[]) {
        bound = args;
        return stmt;
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        const res = await stmt.all<T>();
        return res.results[0] ?? null;
      },
      async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
        const norm = sql.replace(/\s+/g, " ").trim();
        const rows = db.executeSelect(norm, bound);
        return { results: rows as T[] };
      },
      async run(): Promise<{ meta: { last_row_id: number; changes: number } }> {
        const norm = sql.replace(/\s+/g, " ").trim();
        return { meta: db.executeWrite(norm, bound) };
      },
    };
    return stmt;
  }

  private filterItems(norm: string, bound: unknown[]): CatalogItemRow[] {
    let idx = 0;
    const locale = String(bound[idx++]);
    let list = this.items.filter((it) => it.locale === locale);

    if (norm.includes("status = ?")) {
      const status = String(bound[idx++]);
      list = list.filter((it) => it.status === status);
    } else if (norm.includes("status = 'active'")) {
      list = list.filter((it) => it.status === "active");
    }

    if (norm.includes("category = ?")) {
      const cat = String(bound[idx++]);
      list = list.filter((it) => it.category === cat);
    }

    if (norm.includes("unit = ?")) {
      const unit = String(bound[idx++]);
      list = list.filter((it) => it.unit === unit);
    }

    if (norm.includes("name_lower LIKE ?")) {
      const pat = String(bound[idx++]).replace(/%/g, "").toLowerCase();
      idx++; // second LIKE param
      list = list.filter(
        (it) =>
          it.name_lower.includes(pat) ||
          it.synonyms_json.toLowerCase().includes(pat)
      );
    }

    return list;
  }

  private executeSelect(norm: string, bound: unknown[]): unknown[] {
    // Health counts grouped by status
    if (norm.startsWith("SELECT status, COUNT(*) as count FROM catalog_items")) {
      const locale = String(bound[0]);
      const counts = new Map<string, number>();
      for (const it of this.items) {
        if (it.locale !== locale) continue;
        counts.set(it.status, (counts.get(it.status) || 0) + 1);
      }
      return Array.from(counts.entries()).map(([status, count]) => ({
        status,
        count,
      }));
    }

    // Category facet counts
    if (norm.startsWith("SELECT category, COUNT(*) as count FROM catalog_items")) {
      const locale = String(bound[0]);
      const status = String(bound[1]);
      const counts = new Map<string, number>();
      for (const it of this.items) {
        if (it.locale !== locale || it.status !== status) continue;
        counts.set(it.category, (counts.get(it.category) || 0) + 1);
      }
      return Array.from(counts.entries()).map(([category, count]) => ({
        category,
        count,
      }));
    }

    // Unit facet counts
    if (norm.startsWith("SELECT unit, COUNT(*) as count FROM catalog_items")) {
      const locale = String(bound[0]);
      const status = String(bound[1]);
      const counts = new Map<string, number>();
      for (const it of this.items) {
        if (it.locale !== locale || it.status !== status) continue;
        counts.set(it.unit, (counts.get(it.unit) || 0) + 1);
      }
      return Array.from(counts.entries()).map(([unit, count]) => ({
        unit,
        count,
      }));
    }

    // Total count for paginated items
    if (norm.startsWith("SELECT COUNT(*) as total FROM catalog_items")) {
      return [{ total: this.filterItems(norm, bound).length }];
    }

    // Item by ID
    if (norm.includes("FROM catalog_items WHERE id = ?")) {
      const id = Number(bound[0]);
      const found = this.items.find((it) => it.id === id);
      return found ? [{ ...found }] : [];
    }

    // Duplicate name check (with or without id != ?)
    if (norm.includes("FROM catalog_items WHERE locale = ? AND name_lower = ?")) {
      const locale = String(bound[0]);
      const nameLower = String(bound[1]);
      const excludeId = norm.includes("id != ?") ? Number(bound[2]) : null;
      const found = this.items.find(
        (it) =>
          it.locale === locale &&
          it.name_lower === nameLower &&
          (excludeId === null || it.id !== excludeId)
      );
      return found ? [{ id: found.id, status: found.status }] : [];
    }

    // Active items list or paginated list
    if (norm.includes("FROM catalog_items WHERE")) {
      let list = this.filterItems(norm, bound);
      list = [...list].sort((a, b) => a.name_lower.localeCompare(b.name_lower));
      if (norm.includes("LIMIT ? OFFSET ?")) {
        const limit = Number(bound[bound.length - 2]);
        const offset = Number(bound[bound.length - 1]);
        list = list.slice(offset, offset + limit);
      }
      return list.map((it) => ({ ...it }));
    }

    // Max release version
    if (norm.includes("MAX(version)")) {
      const locale = String(bound[0]);
      const maxVersion = this.releases
        .filter((r) => r.locale === locale)
        .reduce((max, r) => Math.max(max, r.version), 0);
      return [{ max_version: maxVersion }];
    }

    // Specific release by locale + version
    if (norm.includes("FROM catalog_releases WHERE locale = ? AND version = ?")) {
      const locale = String(bound[0]);
      const version = Number(bound[1]);
      const found = this.releases.find(
        (r) => r.locale === locale && r.version === version
      );
      return found ? [{ ...found }] : [];
    }

    // Live release
    if (norm.includes("FROM catalog_releases WHERE locale = ? AND is_live = 1")) {
      const locale = String(bound[0]);
      const found = this.releases
        .filter((r) => r.locale === locale && r.is_live === 1)
        .sort((a, b) => b.version - a.version)[0];
      return found ? [{ ...found }] : [];
    }

    // All releases
    if (norm.includes("FROM catalog_releases WHERE locale = ?")) {
      const locale = String(bound[0]);
      return this.releases
        .filter((r) => r.locale === locale)
        .sort((a, b) => b.version - a.version)
        .map((r) => ({ ...r }));
    }

    // Latest publish/rollback audit log ID
    if (
      norm.includes("FROM catalog_audit_log WHERE locale = ? AND action IN ('publish', 'rollback')")
    ) {
      const locale = String(bound[0]);
      const found = [...this.auditLogs]
        .filter(
          (l) =>
            l.locale === locale &&
            (l.action === "publish" || l.action === "rollback")
        )
        .sort((a, b) => b.id - a.id)[0];
      return found ? [{ id: found.id }] : [];
    }

    // Pending audit logs since last publish
    if (norm.includes("FROM catalog_audit_log WHERE locale = ? AND id > ?")) {
      const locale = String(bound[0]);
      const sinceId = Number(bound[1]);
      return [...this.auditLogs]
        .filter(
          (l) =>
            l.locale === locale &&
            l.id > sinceId &&
            ["create", "update", "archive", "restore"].includes(l.action)
        )
        .sort((a, b) => b.id - a.id);
    }

    return [];
  }

  private executeWrite(
    norm: string,
    bound: unknown[]
  ): { last_row_id: number; changes: number } {
    const now = new Date().toISOString();

    if (norm.startsWith("INSERT INTO catalog_items")) {
      const row: CatalogItemRow = {
        id: this.nextItemId++,
        locale: String(bound[0]),
        name: String(bound[1]),
        name_lower: String(bound[2]),
        category: String(bound[3]),
        unit: String(bound[4]),
        synonyms_json: String(bound[5]),
        status: "active",
        notes: String(bound[6] ?? ""),
        created_at: now,
        updated_at: now,
        updated_by: String(bound[7]),
      };
      this.items.push(row);
      return { last_row_id: row.id, changes: 1 };
    }

    if (norm.startsWith("UPDATE catalog_items SET name = ?")) {
      const id = Number(bound[7]);
      const row = this.items.find((it) => it.id === id);
      if (!row) return { last_row_id: 0, changes: 0 };
      row.name = String(bound[0]);
      row.name_lower = String(bound[1]);
      row.category = String(bound[2]);
      row.unit = String(bound[3]);
      row.synonyms_json = String(bound[4]);
      row.notes = String(bound[5]);
      row.updated_by = String(bound[6]);
      row.updated_at = now;
      return { last_row_id: id, changes: 1 };
    }

    if (norm.startsWith("UPDATE catalog_items SET category = ?, unit = ?")) {
      const id = Number(bound[3]);
      const row = this.items.find((it) => it.id === id);
      if (!row) return { last_row_id: 0, changes: 0 };
      row.category = String(bound[0]);
      row.unit = String(bound[1]);
      row.updated_by = String(bound[2]);
      row.updated_at = now;
      return { last_row_id: id, changes: 1 };
    }

    if (norm.startsWith("UPDATE catalog_items SET status = 'archived'")) {
      const id = Number(bound[1]);
      const row = this.items.find((it) => it.id === id);
      if (!row) return { last_row_id: 0, changes: 0 };
      row.status = "archived";
      row.updated_by = String(bound[0]);
      row.updated_at = now;
      return { last_row_id: id, changes: 1 };
    }

    if (norm.startsWith("UPDATE catalog_items SET status = 'active'")) {
      const id = Number(bound[1]);
      const row = this.items.find((it) => it.id === id);
      if (!row) return { last_row_id: 0, changes: 0 };
      row.status = "active";
      row.updated_by = String(bound[0]);
      row.updated_at = now;
      return { last_row_id: id, changes: 1 };
    }

    if (norm.startsWith("INSERT INTO catalog_audit_log")) {
      const row: AuditLogRow = {
        id: this.nextAuditId++,
        locale: String(bound[0]),
        item_id: bound[1] === null ? null : Number(bound[1]),
        action: String(bound[2]),
        before_json: bound[3] === null ? null : String(bound[3]),
        after_json: bound[4] === null ? null : String(bound[4]),
        actor_email: String(bound[5]),
        created_at: now,
      };
      this.auditLogs.push(row);
      return { last_row_id: row.id, changes: 1 };
    }

    if (norm.startsWith("UPDATE catalog_releases SET is_live = 0")) {
      const locale = String(bound[0]);
      let changes = 0;
      for (const r of this.releases) {
        if (r.locale === locale) {
          r.is_live = 0;
          changes++;
        }
      }
      return { last_row_id: 0, changes };
    }

    if (norm.startsWith("UPDATE catalog_releases SET is_live = 1")) {
      const locale = String(bound[0]);
      const version = Number(bound[1]);
      const row = this.releases.find(
        (r) => r.locale === locale && r.version === version
      );
      if (!row) return { last_row_id: 0, changes: 0 };
      row.is_live = 1;
      return { last_row_id: row.id, changes: 1 };
    }

    if (norm.startsWith("INSERT INTO catalog_releases")) {
      const row: CatalogReleaseRow = {
        id: this.nextReleaseId++,
        locale: String(bound[0]),
        version: Number(bound[1]),
        schema_version: Number(bound[2]),
        item_count: Number(bound[3]),
        synonym_count: Number(bound[4]),
        raw_bytes: Number(bound[5]),
        gzip_bytes: Number(bound[6]),
        sha256: String(bound[7]),
        r2_key: String(bound[8]),
        release_notes: String(bound[9] ?? ""),
        published_by: String(bound[10]),
        published_at: String(bound[11]),
        is_live: 1,
      };
      this.releases.push(row);
      return { last_row_id: row.id, changes: 1 };
    }

    return { last_row_id: 0, changes: 0 };
  }
}

export function createTestEnv(overrides: Partial<Env> = {}): {
  env: Env;
  db: MemoryD1Database;
  r2: MemoryR2Bucket;
} {
  const db = new MemoryD1Database();
  const r2 = new MemoryR2Bucket();
  const env: Env = {
    ASSETS: {
      fetch: async () => new Response("SPA HTML"),
    } as unknown as Fetcher,
    CATALOG_DB: db as unknown as D1Database,
    CATALOG_CDN: r2 as unknown as R2Bucket,
    ENVIRONMENT: "development",
    CDN_PUBLIC_BASE_URL: "https://cdn.efflorescelabs.com",
    CF_ACCESS_TEAM_DOMAIN: "lucky-pond-a026.cloudflareaccess.com",
    CF_ACCESS_AUD: "test-aud-tag",
    ...overrides,
  };
  return { env, db, r2 };
}

export const dummyCtx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;
