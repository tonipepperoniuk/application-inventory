import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type {
  CatalogManifest,
  PublishedCatalogItem,
} from "../../shared/catalog";
import workerEntry from "../index";
import { createTestEnv, dummyCtx } from "./testHelpers";

describe("Worker API & R2 Publish Pipeline", () => {
  it("supports item CRUD, bulk update, and audit logging", async () => {
    const { env, db } = createTestEnv();

    // Create item
    const createRes = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Acorn Squash",
          category: "Produce",
          unit: "bottle",
          synonyms: ["acorn squashes"],
        }),
      }),
      env,
      dummyCtx
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { item: { id: number; unit: string } };
    expect(created.item.unit).toBe("bottle");

    // Patch unit to pcs
    const patchRes = await workerEntry.fetch(
      new Request(`https://catalog.efflorescelabs.com/api/items/${created.item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unit: "pcs" }),
      }),
      env,
      dummyCtx
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { item: { unit: string } };
    expect(patched.item.unit).toBe("pcs");

    // Bulk per-item patch (used by Audit Queue "Apply all suggestions")
    const bulkPatchRes = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/items/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "patch",
          patches: [{ id: created.item.id, category: "Produce", unit: "pcs" }],
        }),
      }),
      env,
      dummyCtx
    );
    expect(bulkPatchRes.status).toBe(200);

    // Bulk archive
    const bulkRes = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/items/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [created.item.id], action: "archive" }),
      }),
      env,
      dummyCtx
    );
    expect(bulkRes.status).toBe(200);
    expect(db.items[0].status).toBe("archived");
    expect(db.auditLogs.length).toBe(4); // create, update, bulk-patch, archive
  });

  it("blocks publish with 422 when cross-category synonym collision exists", async () => {
    const { env, db, r2 } = createTestEnv();
    db.seedItem({ name: "Sweetcorn Cob", category: "Produce", unit: "pcs", synonyms: ["sweetcorn"] });
    db.seedItem({ name: "Tinned Sweetcorn", category: "Pantry", unit: "tin", synonyms: ["sweetcorn"] });

    const publishRes = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: "uk", releaseNotes: "Should fail" }),
      }),
      env,
      dummyCtx
    );

    expect(publishRes.status).toBe(422);
    expect(r2.objects.size).toBe(0);
  });

  it("publishes immutable gzipped snapshot + manifest.json, supports v2, rollback to v1, and bundled export", async () => {
    const { env, db, r2 } = createTestEnv();
    db.seedItem({ name: "Chicken Thighs", category: "Meat", unit: "kg", synonyms: ["chicken thigh"] });
    db.seedItem({ name: "Acorn Squash", category: "Produce", unit: "pcs", synonyms: ["acorn squashes"] });

    // Publish v1
    const pub1 = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: "uk", releaseNotes: "Initial v1" }),
      }),
      env,
      dummyCtx
    );
    expect(pub1.status).toBe(200);

    const gzObj = await r2.get("listi/v1/uk/catalog-v1.json.gz");
    expect(gzObj).not.toBeNull();
    expect(gzObj?.httpMetadata?.cacheControl).toContain("immutable");

    const uncompressed = gunzipSync(new Uint8Array(await gzObj!.arrayBuffer()));
    const parsed = JSON.parse(new TextDecoder().decode(uncompressed)) as PublishedCatalogItem[];

    // Deterministic sort by (category, name): Meat before Produce
    expect(parsed.map((p) => p.name)).toEqual(["Chicken Thighs", "Acorn Squash"]);
    // Strict 4-key Listi schema
    expect(Object.keys(parsed[0]).sort()).toEqual(["category", "name", "synonyms", "unit"]);

    // Verify manifest.json
    const manifestObj = await r2.get("listi/v1/manifest.json");
    const manifest1 = (await manifestObj!.json()) as CatalogManifest;
    expect(manifest1.schemaVersion).toBe(1);
    expect(manifest1.locales.uk.version).toBe(1);
    expect(manifest1.locales.uk.itemCount).toBe(2);
    expect(manifest1.locales.uk.url).toBe(
      "https://cdn.efflorescelabs.com/listi/v1/uk/catalog-v1.json.gz"
    );

    // Add item and publish v2
    db.seedItem({ name: "Sourdough Loaf", category: "Bakery", unit: "loaf", synonyms: ["sourdough"] });
    const pub2 = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/publish", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: "uk", releaseNotes: "Added sourdough" }),
      }),
      env,
      dummyCtx
    );
    expect(pub2.status).toBe(200);
    expect(r2.objects.has("listi/v1/uk/catalog-v1.json.gz")).toBe(true);
    expect(r2.objects.has("listi/v1/uk/catalog-v2.json.gz")).toBe(true);

    // Rollback to v1
    const rbRes = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/releases/1/rollback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: "uk" }),
      }),
      env,
      dummyCtx
    );
    expect(rbRes.status).toBe(200);

    const manifestAfterRb = (await (
      await r2.get("listi/v1/manifest.json")
    )!.json()) as CatalogManifest;
    expect(manifestAfterRb.locales.uk.version).toBe(1);

    // Bundled export reflects live v1 (2 items)
    const exportRes = await workerEntry.fetch(
      new Request("https://catalog.efflorescelabs.com/api/export/bundled?locale=uk&source=live"),
      env,
      dummyCtx
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("X-Catalog-Source")).toBe("live-v1");
    const exported = (await exportRes.json()) as PublishedCatalogItem[];
    expect(exported.length).toBe(2);
  });
});
