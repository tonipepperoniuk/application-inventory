import type {
  AuditReport,
  CatalogItem,
  CatalogRelease,
  HealthResponse,
  ItemsListResponse,
  MatchTestResponse,
  ReleasesResponse,
} from "../../shared/catalog";

export class ApiError extends Error {
  status: number;
  payload: unknown;

  constructor(message: string, status: number, payload?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.payload = payload;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const errObj = data as { error?: string; detail?: string; details?: string[] } | null;
    const message =
      errObj?.detail ||
      (Array.isArray(errObj?.details) ? errObj.details.join(" ") : null) ||
      errObj?.error ||
      `Request failed (${res.status})`;
    throw new ApiError(message, res.status, data);
  }

  return data as T;
}

export function fetchHealth(locale = "uk"): Promise<HealthResponse> {
  return requestJson<HealthResponse>(`/api/health?locale=${encodeURIComponent(locale)}`);
}

export interface FetchItemsParams {
  locale?: string;
  q?: string;
  category?: string;
  unit?: string;
  status?: "active" | "archived";
  sort?: string;
  page?: number;
  limit?: number;
}

export function fetchItems(params: FetchItemsParams): Promise<ItemsListResponse> {
  const qs = new URLSearchParams();
  if (params.locale) qs.set("locale", params.locale);
  if (params.q) qs.set("q", params.q);
  if (params.category) qs.set("category", params.category);
  if (params.unit) qs.set("unit", params.unit);
  if (params.status) qs.set("status", params.status);
  if (params.sort) qs.set("sort", params.sort);
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  return requestJson<ItemsListResponse>(`/api/items?${qs.toString()}`);
}

export function createItem(input: {
  locale?: string;
  name: string;
  category: string;
  unit: string;
  synonyms: string[];
  notes?: string;
}): Promise<{ item: CatalogItem }> {
  return requestJson<{ item: CatalogItem }>("/api/items", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateItem(
  id: number,
  patch: Partial<{
    name: string;
    category: string;
    unit: string;
    synonyms: string[];
    notes: string;
  }>
): Promise<{ item: CatalogItem }> {
  return requestJson<{ item: CatalogItem }>(`/api/items/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function archiveItem(id: number): Promise<{ item: CatalogItem }> {
  return requestJson<{ item: CatalogItem }>(`/api/items/${id}`, {
    method: "DELETE",
  });
}

export function restoreItem(id: number): Promise<{ item: CatalogItem }> {
  return requestJson<{ item: CatalogItem }>(`/api/items/${id}/restore`, {
    method: "POST",
  });
}

export function bulkUpdateItems(payload: {
  ids: number[];
  action: "update" | "archive" | "restore";
  category?: string;
  unit?: string;
}): Promise<{ ok: boolean; updatedCount: number }> {
  return requestJson<{ ok: boolean; updatedCount: number }>("/api/items/bulk", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function bulkPatchItems(
  patches: Array<{
    id: number;
    category?: string;
    unit?: string;
    synonyms?: string[];
  }>
): Promise<{ ok: boolean; updatedCount: number }> {
  return requestJson<{ ok: boolean; updatedCount: number }>("/api/items/bulk", {
    method: "POST",
    body: JSON.stringify({ action: "patch", patches }),
  });
}

export function fetchAudit(locale = "uk"): Promise<AuditReport> {
  return requestJson<AuditReport>(`/api/audit?locale=${encodeURIComponent(locale)}`);
}

export function runMatchTest(
  lines: string[],
  locale = "uk"
): Promise<MatchTestResponse> {
  return requestJson<MatchTestResponse>("/api/match-test", {
    method: "POST",
    body: JSON.stringify({ locale, lines }),
  });
}

export function fetchReleases(locale = "uk"): Promise<ReleasesResponse> {
  return requestJson<ReleasesResponse>(
    `/api/releases?locale=${encodeURIComponent(locale)}`
  );
}

export function publishRelease(
  releaseNotes: string,
  locale = "uk"
): Promise<{ ok: boolean; release: CatalogRelease }> {
  return requestJson<{ ok: boolean; release: CatalogRelease }>("/api/publish", {
    method: "POST",
    body: JSON.stringify({ locale, releaseNotes }),
  });
}

export function rollbackRelease(
  version: number,
  locale = "uk"
): Promise<{ ok: boolean; release: CatalogRelease }> {
  return requestJson<{ ok: boolean; release: CatalogRelease }>(
    `/api/releases/${version}/rollback`,
    {
      method: "POST",
      body: JSON.stringify({ locale }),
    }
  );
}

export function getBundledExportUrl(
  locale = "uk",
  source: "live" | "draft" = "live"
): string {
  return `/api/export/bundled?locale=${encodeURIComponent(locale)}&source=${source}`;
}
