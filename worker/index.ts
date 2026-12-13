import { Hono } from "hono";
import type { HealthResponse } from "../shared/catalog";
import {
  verifyCloudflareAccessMiddleware,
  type AuthenticatedPrincipal,
} from "./auth";
import {
  getCdnPublicBaseUrl,
  getLiveRelease,
  getPendingDiffSummary,
} from "./db";
import { handleAuditRoute, handleMatchTestRoute } from "./routes/audit";
import {
  handleArchiveItem,
  handleBulkItems,
  handleCreateItem,
  handleListItems,
  handleRestoreItem,
  handleUpdateItem,
} from "./routes/items";
import {
  handleExportBundled,
  handleListReleases,
  handlePublishRelease,
  handleRollbackRelease,
} from "./routes/publish";

type AppEnv = {
  Bindings: Env;
  Variables: {
    principal: AuthenticatedPrincipal;
  };
};

const app = new Hono<AppEnv>();

// Protect all /api/* routes with Cloudflare Access Zero-Trust JWT verification
app.use("/api/*", verifyCloudflareAccessMiddleware);

app.get("/api/health", async (c) => {
  const principal = c.get("principal");
  const url = new URL(c.req.url);
  const locale = (url.searchParams.get("locale") || "uk").trim().toLowerCase();
  const cdnBaseUrl = getCdnPublicBaseUrl(c.env);

  const [countsRes, liveRelease, pendingDiff] = await Promise.all([
    c.env.CATALOG_DB.prepare(
      `SELECT status, COUNT(*) as count
       FROM catalog_items
       WHERE locale = ?
       GROUP BY status`
    )
      .bind(locale)
      .all<{ status: string; count: number }>(),
    getLiveRelease(c.env.CATALOG_DB, locale, cdnBaseUrl),
    getPendingDiffSummary(c.env.CATALOG_DB, locale),
  ]);

  let activeItemCount = 0;
  let archivedItemCount = 0;
  for (const row of countsRes.results || []) {
    if (row.status === "archived") archivedItemCount = Number(row.count);
    else activeItemCount = Number(row.count);
  }

  const payload: HealthResponse = {
    ok: true,
    environment: c.env.ENVIRONMENT || "production",
    authMode: principal.mode,
    principalEmail: principal.email,
    locale,
    activeItemCount,
    archivedItemCount,
    liveRelease,
    unpublishedChangeCount: pendingDiff.totalChanges,
    cdnPublicBaseUrl: cdnBaseUrl,
  };

  return c.json(payload);
});

// Inventory CRUD & Bulk
app.get("/api/items", handleListItems);
app.post("/api/items", handleCreateItem);
app.post("/api/items/bulk", handleBulkItems);
app.patch("/api/items/:id", handleUpdateItem);
app.delete("/api/items/:id", handleArchiveItem);
app.post("/api/items/:id/restore", handleRestoreItem);

// Audit & Aisle Matching Playground
app.get("/api/audit", handleAuditRoute);
app.post("/api/match-test", handleMatchTestRoute);

// Releases, Publish, Rollback & Bundled Export
app.get("/api/releases", handleListReleases);
app.post("/api/publish", handlePublishRelease);
app.post("/api/releases/:version/rollback", handleRollbackRelease);
app.get("/api/export/bundled", handleExportBundled);

app.onError((err, c) => {
  const path = new URL(c.req.url).pathname;
  console.error(
    JSON.stringify({
      message: "Unhandled Worker API error",
      path,
      errorName: err.name,
      error: err.message,
    })
  );

  return c.json(
    {
      error: "Internal Server Error",
      detail: err.message || "Unexpected Worker error",
    },
    500
  );
});

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return app.fetch(request, env, ctx);
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
