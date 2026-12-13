import type { Context } from "hono";
import {
  CATEGORY_SET,
  UNIT_SET,
  type ItemsListResponse,
} from "../../shared/catalog";
import type { AuthenticatedPrincipal } from "../auth";
import {
  getItemById,
  logAuditEvent,
  mapItemRow,
  type CatalogItemRow,
} from "../db";
import { normalizeSynonyms, validateSingleItemInput } from "../validator";

type AppContext = Context<{
  Bindings: Env;
  Variables: { principal: AuthenticatedPrincipal };
}>;

const SORT_COLUMNS: Record<string, string> = {
  name_asc: "name_lower ASC",
  name_desc: "name_lower DESC",
  category_asc: "category ASC, name_lower ASC",
  updated_desc: "updated_at DESC, id DESC",
  unit_asc: "unit ASC, name_lower ASC",
};

export async function handleListItems(c: AppContext): Promise<Response> {
  const url = new URL(c.req.url);
  const locale = (url.searchParams.get("locale") || "uk").trim().toLowerCase();
  const status = url.searchParams.get("status") === "archived" ? "archived" : "active";
  const q = (url.searchParams.get("q") || "").trim().toLowerCase();
  const category = (url.searchParams.get("category") || "").trim();
  const unit = (url.searchParams.get("unit") || "").trim();
  const sortKey = url.searchParams.get("sort") || "name_asc";
  const orderBy = SORT_COLUMNS[sortKey] || SORT_COLUMNS.name_asc;

  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const limit = Math.min(
    200,
    Math.max(1, Number.parseInt(url.searchParams.get("limit") || "50", 10) || 50)
  );
  const offset = (page - 1) * limit;

  const whereClauses: string[] = ["locale = ?", "status = ?"];
  const params: unknown[] = [locale, status];

  if (category) {
    whereClauses.push("category = ?");
    params.push(category);
  }
  if (unit) {
    whereClauses.push("unit = ?");
    params.push(unit);
  }
  if (q) {
    whereClauses.push("(name_lower LIKE ? OR LOWER(synonyms_json) LIKE ?)");
    const pattern = `%${q}%`;
    params.push(pattern, pattern);
  }

  const whereSql = whereClauses.join(" AND ");

  const [countRes, itemsRes, catRes, unitRes] = await Promise.all([
    c.env.CATALOG_DB.prepare(
      `SELECT COUNT(*) as total FROM catalog_items WHERE ${whereSql}`
    )
      .bind(...params)
      .first<{ total: number }>(),
    c.env.CATALOG_DB.prepare(
      `SELECT id, locale, name, name_lower, category, unit, synonyms_json, status, notes, created_at, updated_at, updated_by
       FROM catalog_items
       WHERE ${whereSql}
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`
    )
      .bind(...params, limit, offset)
      .all<CatalogItemRow>(),
    c.env.CATALOG_DB.prepare(
      `SELECT category, COUNT(*) as count
       FROM catalog_items
       WHERE locale = ? AND status = ?
       GROUP BY category`
    )
      .bind(locale, status)
      .all<{ category: string; count: number }>(),
    c.env.CATALOG_DB.prepare(
      `SELECT unit, COUNT(*) as count
       FROM catalog_items
       WHERE locale = ? AND status = ?
       GROUP BY unit`
    )
      .bind(locale, status)
      .all<{ unit: string; count: number }>(),
  ]);

  const total = Number(countRes?.total || 0);
  const categoryCounts: Record<string, number> = {};
  for (const row of catRes.results || []) {
    categoryCounts[row.category] = Number(row.count);
  }
  const unitCounts: Record<string, number> = {};
  for (const row of unitRes.results || []) {
    unitCounts[row.unit] = Number(row.count);
  }

  const payload: ItemsListResponse = {
    items: (itemsRes.results || []).map(mapItemRow),
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    categoryCounts,
    unitCounts,
  };

  return c.json(payload);
}

export async function handleCreateItem(c: AppContext): Promise<Response> {
  const principal = c.get("principal");
  const body = await c.req.json<{
    locale?: string;
    name?: string;
    category?: string;
    unit?: string;
    synonyms?: string[];
    notes?: string;
  }>();

  const locale = (body.locale || "uk").trim().toLowerCase();
  const name = (body.name || "").trim();
  const category = (body.category || "").trim();
  const unit = (body.unit || "").trim();
  const synonyms = normalizeSynonyms(body.synonyms ?? []);
  const notes = (body.notes || "").trim();

  const validation = validateSingleItemInput({ name, category, unit, synonyms });
  if (!validation.valid) {
    return c.json(
      { error: "Validation failed", details: validation.errors },
      400
    );
  }

  const nameLower = name.toLowerCase();
  const existing = await c.env.CATALOG_DB.prepare(
    `SELECT id, status FROM catalog_items WHERE locale = ? AND name_lower = ?`
  )
    .bind(locale, nameLower)
    .first<{ id: number; status: string }>();

  if (existing) {
    return c.json(
      {
        error: "Duplicate item name",
        detail:
          existing.status === "archived"
            ? `An archived item named '${name}' already exists (ID #${existing.id}). Restore it instead.`
            : `An active item named '${name}' already exists (ID #${existing.id}).`,
      },
      409
    );
  }

  const insertRes = await c.env.CATALOG_DB.prepare(
    `INSERT INTO catalog_items (locale, name, name_lower, category, unit, synonyms_json, status, notes, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`
  )
    .bind(
      locale,
      name,
      nameLower,
      category,
      unit,
      JSON.stringify(synonyms),
      notes,
      principal.email
    )
    .run();

  const newId = Number(insertRes.meta.last_row_id);
  const created = await getItemById(c.env.CATALOG_DB, newId);

  await logAuditEvent(c.env.CATALOG_DB, {
    locale,
    itemId: newId,
    action: "create",
    before: null,
    after: created,
    actorEmail: principal.email,
  });

  return c.json({ item: created }, 201);
}

export async function handleUpdateItem(c: AppContext): Promise<Response> {
  const principal = c.get("principal");
  const id = Number.parseInt(c.req.param("id") || "", 10);
  if (!Number.isFinite(id) || id <= 0) {
    return c.json({ error: "Invalid item ID" }, 400);
  }

  const existing = await getItemById(c.env.CATALOG_DB, id);
  if (!existing) {
    return c.json({ error: "Item not found" }, 404);
  }

  const body = await c.req.json<{
    name?: string;
    category?: string;
    unit?: string;
    synonyms?: string[];
    notes?: string;
  }>();

  const nextName = body.name !== undefined ? body.name.trim() : existing.name;
  const nextCategory =
    body.category !== undefined ? body.category.trim() : existing.category;
  const nextUnit = body.unit !== undefined ? body.unit.trim() : existing.unit;
  const nextSynonyms =
    body.synonyms !== undefined
      ? normalizeSynonyms(body.synonyms)
      : existing.synonyms;
  const nextNotes =
    body.notes !== undefined ? body.notes.trim() : existing.notes;

  const validation = validateSingleItemInput({
    name: nextName,
    category: nextCategory,
    unit: nextUnit,
    synonyms: nextSynonyms,
  });

  if (!validation.valid) {
    return c.json(
      { error: "Validation failed", details: validation.errors },
      400
    );
  }

  const nextNameLower = nextName.toLowerCase();
  if (nextNameLower !== existing.name.toLowerCase()) {
    const dupe = await c.env.CATALOG_DB.prepare(
      `SELECT id FROM catalog_items WHERE locale = ? AND name_lower = ? AND id != ?`
    )
      .bind(existing.locale, nextNameLower, id)
      .first<{ id: number }>();

    if (dupe) {
      return c.json(
        {
          error: "Duplicate item name",
          detail: `Another item named '${nextName}' already exists (ID #${dupe.id}).`,
        },
        409
      );
    }
  }

  await c.env.CATALOG_DB.prepare(
    `UPDATE catalog_items
     SET name = ?, name_lower = ?, category = ?, unit = ?, synonyms_json = ?, notes = ?,
         updated_at = datetime('now'), updated_by = ?
     WHERE id = ?`
  )
    .bind(
      nextName,
      nextNameLower,
      nextCategory,
      nextUnit,
      JSON.stringify(nextSynonyms),
      nextNotes,
      principal.email,
      id
    )
    .run();

  const updated = await getItemById(c.env.CATALOG_DB, id);

  await logAuditEvent(c.env.CATALOG_DB, {
    locale: existing.locale,
    itemId: id,
    action: "update",
    before: existing,
    after: updated,
    actorEmail: principal.email,
  });

  return c.json({ item: updated });
}

export async function handleArchiveItem(c: AppContext): Promise<Response> {
  const principal = c.get("principal");
  const id = Number.parseInt(c.req.param("id") || "", 10);
  if (!Number.isFinite(id) || id <= 0) {
    return c.json({ error: "Invalid item ID" }, 400);
  }

  const existing = await getItemById(c.env.CATALOG_DB, id);
  if (!existing) {
    return c.json({ error: "Item not found" }, 404);
  }

  await c.env.CATALOG_DB.prepare(
    `UPDATE catalog_items
     SET status = 'archived', updated_at = datetime('now'), updated_by = ?
     WHERE id = ?`
  )
    .bind(principal.email, id)
    .run();

  const updated = await getItemById(c.env.CATALOG_DB, id);

  await logAuditEvent(c.env.CATALOG_DB, {
    locale: existing.locale,
    itemId: id,
    action: "archive",
    before: existing,
    after: updated,
    actorEmail: principal.email,
  });

  return c.json({ item: updated });
}

export async function handleRestoreItem(c: AppContext): Promise<Response> {
  const principal = c.get("principal");
  const id = Number.parseInt(c.req.param("id") || "", 10);
  if (!Number.isFinite(id) || id <= 0) {
    return c.json({ error: "Invalid item ID" }, 400);
  }

  const existing = await getItemById(c.env.CATALOG_DB, id);
  if (!existing) {
    return c.json({ error: "Item not found" }, 404);
  }

  await c.env.CATALOG_DB.prepare(
    `UPDATE catalog_items
     SET status = 'active', updated_at = datetime('now'), updated_by = ?
     WHERE id = ?`
  )
    .bind(principal.email, id)
    .run();

  const updated = await getItemById(c.env.CATALOG_DB, id);

  await logAuditEvent(c.env.CATALOG_DB, {
    locale: existing.locale,
    itemId: id,
    action: "restore",
    before: existing,
    after: updated,
    actorEmail: principal.email,
  });

  return c.json({ item: updated });
}

export async function handleBulkItems(c: AppContext): Promise<Response> {
  const principal = c.get("principal");
  const body = await c.req.json<{
    ids?: number[];
    action?: "update" | "archive" | "restore" | "patch";
    category?: string;
    unit?: string;
    patches?: Array<{
      id: number;
      category?: string;
      unit?: string;
      synonyms?: string[];
    }>;
  }>();

  // Per-item bulk patch mode (used by Audit Queue "Apply all suggestions")
  if (Array.isArray(body.patches) && body.patches.length > 0) {
    if (body.patches.length > 500) {
      return c.json({ error: "Maximum 500 items per bulk operation" }, 400);
    }

    let updatedCount = 0;
    for (const patch of body.patches) {
      if (!Number.isInteger(patch.id) || patch.id <= 0) continue;
      if (patch.category && !CATEGORY_SET.has(patch.category)) {
        return c.json({ error: `Invalid category '${patch.category}'` }, 400);
      }
      if (patch.unit && !UNIT_SET.has(patch.unit)) {
        return c.json({ error: `Invalid unit '${patch.unit}'` }, 400);
      }

      const existing = await getItemById(c.env.CATALOG_DB, patch.id);
      if (!existing) continue;

      const nextCategory = patch.category || existing.category;
      const nextUnit = patch.unit || existing.unit;
      const nextSynonyms =
        patch.synonyms !== undefined
          ? normalizeSynonyms(patch.synonyms)
          : existing.synonyms;

      await c.env.CATALOG_DB.prepare(
        `UPDATE catalog_items
         SET name = ?, name_lower = ?, category = ?, unit = ?, synonyms_json = ?, notes = ?,
             updated_at = datetime('now'), updated_by = ?
         WHERE id = ?`
      )
        .bind(
          existing.name,
          existing.name.toLowerCase(),
          nextCategory,
          nextUnit,
          JSON.stringify(nextSynonyms),
          existing.notes,
          principal.email,
          patch.id
        )
        .run();

      const after = await getItemById(c.env.CATALOG_DB, patch.id);
      await logAuditEvent(c.env.CATALOG_DB, {
        locale: existing.locale,
        itemId: patch.id,
        action: "update",
        before: existing,
        after,
        actorEmail: principal.email,
      });
      updatedCount++;
    }

    return c.json({ ok: true, updatedCount });
  }

  const ids = Array.isArray(body.ids)
    ? Array.from(
        new Set(
          body.ids.filter((id): id is number => Number.isInteger(id) && id > 0)
        )
      )
    : [];

  if (ids.length === 0) {
    return c.json({ error: "No valid item IDs provided" }, 400);
  }

  if (ids.length > 500) {
    return c.json({ error: "Maximum 500 items per bulk operation" }, 400);
  }

  const action = body.action || "update";

  if (action === "update") {
    if (!body.category && !body.unit) {
      return c.json(
        { error: "Provide at least category or unit for bulk update" },
        400
      );
    }
    if (body.category && !CATEGORY_SET.has(body.category)) {
      return c.json({ error: `Invalid category '${body.category}'` }, 400);
    }
    if (body.unit && !UNIT_SET.has(body.unit)) {
      return c.json({ error: `Invalid unit '${body.unit}'` }, 400);
    }
  }

  let updatedCount = 0;

  for (const id of ids) {
    const existing = await getItemById(c.env.CATALOG_DB, id);
    if (!existing) continue;

    if (action === "archive") {
      await c.env.CATALOG_DB.prepare(
        `UPDATE catalog_items SET status = 'archived', updated_at = datetime('now'), updated_by = ? WHERE id = ?`
      )
        .bind(principal.email, id)
        .run();
      const after = await getItemById(c.env.CATALOG_DB, id);
      await logAuditEvent(c.env.CATALOG_DB, {
        locale: existing.locale,
        itemId: id,
        action: "archive",
        before: existing,
        after,
        actorEmail: principal.email,
      });
      updatedCount++;
    } else if (action === "restore") {
      await c.env.CATALOG_DB.prepare(
        `UPDATE catalog_items SET status = 'active', updated_at = datetime('now'), updated_by = ? WHERE id = ?`
      )
        .bind(principal.email, id)
        .run();
      const after = await getItemById(c.env.CATALOG_DB, id);
      await logAuditEvent(c.env.CATALOG_DB, {
        locale: existing.locale,
        itemId: id,
        action: "restore",
        before: existing,
        after,
        actorEmail: principal.email,
      });
      updatedCount++;
    } else {
      const nextCategory = body.category || existing.category;
      const nextUnit = body.unit || existing.unit;
      await c.env.CATALOG_DB.prepare(
        `UPDATE catalog_items SET category = ?, unit = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ?`
      )
        .bind(nextCategory, nextUnit, principal.email, id)
        .run();
      const after = await getItemById(c.env.CATALOG_DB, id);
      await logAuditEvent(c.env.CATALOG_DB, {
        locale: existing.locale,
        itemId: id,
        action: "update",
        before: existing,
        after,
        actorEmail: principal.email,
      });
      updatedCount++;
    }
  }

  return c.json({ ok: true, updatedCount });
}
