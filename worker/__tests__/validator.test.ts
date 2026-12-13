import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { CatalogItem } from "../../shared/catalog";
import { classifyItemCategory, suggestUnitForItem } from "../classifier";
import {
  isNoiseName,
  runCatalogAudit,
  suggestSingularPluralSynonym,
  validateSingleItemInput,
} from "../validator";

function makeItem(overrides: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id: 1,
    locale: "uk",
    name: "Chicken Thighs",
    category: "Meat",
    unit: "kg",
    synonyms: ["chicken thigh"],
    status: "active",
    notes: "",
    createdAt: "2026-12-13T00:00:00Z",
    updatedAt: "2026-12-13T00:00:00Z",
    updatedBy: "seed",
    ...overrides,
  };
}

describe("Catalog Validation & Hygiene Engine", () => {
  it("passes cleanly when all active items satisfy schema and hygiene rules", () => {
    const report = runCatalogAudit([
      makeItem({ id: 1, name: "Chicken Thighs", category: "Meat", unit: "kg", synonyms: ["chicken thigh"] }),
      makeItem({ id: 2, name: "Acorn Squash", category: "Produce", unit: "pcs", synonyms: ["acorn squashes"] }),
    ]);
    expect(report.canPublish).toBe(true);
    expect(report.blockingErrorCount).toBe(0);
    expect(report.warningCount).toBe(0);
  });

  it("blocks on invalid category, invalid unit, empty/too-long name, and blocklisted generic synonym", () => {
    const report = runCatalogAudit([
      makeItem({ id: 1, name: "Mystery Item", category: "Hardware", unit: "gallon", synonyms: ["oil"] }),
      makeItem({
        id: 2,
        name: "This Item Name Is Way Too Long For The Listi Catalog Schema Limit",
        category: "Pantry",
        unit: "pack",
        synonyms: ["long item"],
      }),
    ]);

    expect(report.canPublish).toBe(false);
    const codes = report.groups.map((g) => g.code);
    expect(codes).toContain("invalid_category");
    expect(codes).toContain("invalid_unit");
    expect(codes).toContain("blocklisted_synonym");
    expect(codes).toContain("invalid_name_length");
  });

  it("blocks on duplicate active names and cross-category synonym collisions", () => {
    const report = runCatalogAudit([
      makeItem({ id: 1, name: "Sweetcorn", category: "Produce", unit: "pcs", synonyms: ["corn"] }),
      makeItem({ id: 2, name: "sweetcorn", category: "Pantry", unit: "tin", synonyms: ["corn"] }),
    ]);

    expect(report.canPublish).toBe(false);
    const codes = report.groups.map((g) => g.code);
    expect(codes).toContain("duplicate_name");
    expect(codes).toContain("cross_category_synonym");
  });

  it("surfaces advisory warnings without blocking publish (e.g. Acorn Squash -> bottle)", () => {
    const report = runCatalogAudit([
      makeItem({ id: 1, name: "Acorn Squash", category: "Produce", unit: "bottle", synonyms: [] }),
      makeItem({ id: 2, name: "2 Chopped Onions", category: "Produce", unit: "pcs", synonyms: ["onions chopped"] }),
      makeItem({ id: 3, name: "Crème Fraîche", category: "Dairy", unit: "pot", synonyms: ["creme fraiche"] }),
    ]);

    expect(report.canPublish).toBe(true);
    expect(report.blockingErrorCount).toBe(0);
    expect(report.warningCount).toBeGreaterThanOrEqual(4);

    const codes = report.groups.map((g) => g.code);
    expect(codes).toContain("suspicious_unit");
    expect(codes).toContain("missing_synonyms");
    expect(codes).toContain("recipe_noise_name");
    expect(codes).toContain("non_ascii_chars");

    const suspiciousGroup = report.groups.find((g) => g.code === "suspicious_unit");
    expect(suspiciousGroup?.issues[0]?.suggestedUnit).toBe("pcs");
  });

  it("detects recipe-noise names and suggests singular/plural synonyms accurately", () => {
    expect(isNoiseName("Chopped Tomatoes")).toBe(true);
    expect(isNoiseName("Milk Or Cream")).toBe(true);
    expect(isNoiseName("Salt And Vinegar Crisps")).toBe(false);
    expect(isNoiseName("Acorn Squash")).toBe(false);

    expect(suggestSingularPluralSynonym("Anaheim Pepper")).toEqual(["anaheim peppers"]);
    expect(suggestSingularPluralSynonym("Strawberries")).toEqual(["strawberry"]);
  });

  it("validates single item input on create/update", () => {
    const bad = validateSingleItemInput({
      name: "Olive Oil",
      category: "Pantry",
      unit: "bottle",
      synonyms: ["oil"],
    });
    expect(bad.valid).toBe(false);
    expect(bad.errors[0]).toContain("blocklisted");
  });

  it("classifies UK catalog items according to policy precedence and flags category_mismatch advisories", () => {
    expect(classifyItemCategory("Acorn Squash")).toBe("Produce");
    expect(classifyItemCategory("Frozen Peas")).toBe("Frozen");
    expect(classifyItemCategory("Canned Chopped Tomatoes")).toBe("Pantry");
    expect(classifyItemCategory("Camomile Tea")).toBe("Breakfast");
    expect(classifyItemCategory("Baby Laundry Detergent")).toBe("Household");
    expect(classifyItemCategory("Tuna Steak")).toBe("Meat");
    expect(classifyItemCategory("Tuna")).toBe("Pantry");
    expect(classifyItemCategory("Prosecco")).toBe("Beer, Wine & Spirits");
    expect(classifyItemCategory("London Dry Gin")).toBe("Beer, Wine & Spirits");
    expect(classifyItemCategory("Craft IPA")).toBe("Beer, Wine & Spirits");
    expect(classifyItemCategory("Ginger Beer")).toBe("Drinks");
    expect(classifyItemCategory("Red Wine Vinegar")).toBe("Pantry");

    expect(suggestUnitForItem("Prosecco", "Beer, Wine & Spirits")).toBe("bottle");
    expect(suggestUnitForItem("Craft IPA", "Beer, Wine & Spirits")).toBe("can");
    expect(suggestUnitForItem("Fresh Strawberries", "Produce")).toBe("punnet");
    expect(suggestUnitForItem("Fresh Basil", "Produce")).toBe("bunch");
    expect(suggestUnitForItem("Acorn Squash", "Produce")).toBe("pcs");

    const report = runCatalogAudit([
      makeItem({
        id: 10,
        name: "Frozen Peas",
        category: "Produce",
        unit: "bag",
        synonyms: ["frozen garden peas"],
      }),
    ]);

    expect(report.canPublish).toBe(true);
    const mismatchGroup = report.groups.find((g) => g.code === "category_mismatch");
    expect(mismatchGroup).toBeDefined();
    expect(mismatchGroup?.issues[0]?.suggestedCategory).toBe("Frozen");
  });

  it("validates seed/grocery_catalog_us_ca.json passes with zero blocking errors", () => {
    const seedPath = path.resolve(process.cwd(), "seed/grocery_catalog_us_ca.json");
    const raw = JSON.parse(fs.readFileSync(seedPath, "utf8")) as Array<{
      name: string;
      category: string;
      unit: string;
      synonyms: string[];
    }>;
    expect(raw.length).toBeGreaterThan(1000);

    const items: CatalogItem[] = raw.map((r, idx) =>
      makeItem({
        id: idx + 1,
        locale: "us_ca",
        name: r.name,
        category: r.category,
        unit: r.unit,
        synonyms: r.synonyms,
      })
    );

    const report = runCatalogAudit(items, "us_ca");
    expect(report.blockingErrorCount).toBe(0);
    expect(report.canPublish).toBe(true);
  });

  it("validates seed/grocery_catalog_au_nz.json passes with zero blocking errors", () => {
    const seedPath = path.resolve(process.cwd(), "seed/grocery_catalog_au_nz.json");
    const raw = JSON.parse(fs.readFileSync(seedPath, "utf8")) as Array<{
      name: string;
      category: string;
      unit: string;
      synonyms: string[];
    }>;
    expect(raw.length).toBeGreaterThan(7000);

    const items: CatalogItem[] = raw.map((r, idx) =>
      makeItem({
        id: idx + 1,
        locale: "au_nz",
        name: r.name,
        category: r.category,
        unit: r.unit,
        synonyms: r.synonyms,
      })
    );

    const report = runCatalogAudit(items, "au_nz");
    expect(report.blockingErrorCount).toBe(0);
    expect(report.canPublish).toBe(true);
  });
});
