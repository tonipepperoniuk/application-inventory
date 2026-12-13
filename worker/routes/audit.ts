import type { Context } from "hono";
import type { MatchTestResponse } from "../../shared/catalog";
import type { AuthenticatedPrincipal } from "../auth";
import { loadAllActiveItems } from "../db";
import { matchShoppingList } from "../matcher";
import { runCatalogAudit } from "../validator";

type AppContext = Context<{
  Bindings: Env;
  Variables: { principal: AuthenticatedPrincipal };
}>;

export async function handleAuditRoute(c: AppContext): Promise<Response> {
  const url = new URL(c.req.url);
  const locale = (url.searchParams.get("locale") || "uk").trim().toLowerCase();
  const activeItems = await loadAllActiveItems(c.env.CATALOG_DB, locale);
  const report = runCatalogAudit(activeItems, locale);
  return c.json(report);
}

export async function handleMatchTestRoute(c: AppContext): Promise<Response> {
  const body = await c.req.json<{ locale?: string; lines?: string[] | string }>();
  const locale = (body.locale || "uk").trim().toLowerCase();

  let lines: string[] = [];
  if (Array.isArray(body.lines)) {
    lines = body.lines.map((l) => String(l));
  } else if (typeof body.lines === "string") {
    lines = body.lines.split(/\r?\n/);
  }

  const activeItems = await loadAllActiveItems(c.env.CATALOG_DB, locale);
  const results = matchShoppingList(lines, activeItems);
  const matchedCount = results.filter((r) => r.stage !== "unmatched").length;

  const payload: MatchTestResponse = {
    locale,
    totalLines: results.length,
    matchedCount,
    results,
  };

  return c.json(payload);
}
