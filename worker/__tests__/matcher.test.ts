import { describe, expect, it } from "vitest";
import type { CatalogItem } from "../../shared/catalog";
import { matchShoppingList, normalizeQueryInput } from "../matcher";

const SAMPLE_CATALOG: CatalogItem[] = [
  {
    id: 1,
    locale: "uk",
    name: "Semi-Skimmed Milk",
    category: "Dairy",
    unit: "bottle",
    synonyms: ["semi skimmed milk", "green top milk"],
    status: "active",
    notes: "",
    createdAt: "",
    updatedAt: "",
    updatedBy: "seed",
  },
  {
    id: 2,
    locale: "uk",
    name: "Peas",
    category: "Produce",
    unit: "pack",
    synonyms: ["garden peas"],
    status: "active",
    notes: "",
    createdAt: "",
    updatedAt: "",
    updatedBy: "seed",
  },
  {
    id: 3,
    locale: "uk",
    name: "Frozen Peas",
    category: "Frozen",
    unit: "bag",
    synonyms: ["frozen garden peas"],
    status: "active",
    notes: "",
    createdAt: "",
    updatedAt: "",
    updatedBy: "seed",
  },
  {
    id: 4,
    locale: "uk",
    name: "Courgettes",
    category: "Produce",
    unit: "pcs",
    synonyms: ["courgette", "zucchini"],
    status: "active",
    notes: "",
    createdAt: "",
    updatedAt: "",
    updatedBy: "seed",
  },
  {
    id: 5,
    locale: "uk",
    name: "Bananas",
    category: "Produce",
    unit: "bunch",
    synonyms: ["banana"],
    status: "active",
    notes: "",
    createdAt: "",
    updatedAt: "",
    updatedBy: "seed",
  },
];

describe("Listi 4-Stage Aisle Matcher", () => {
  it("strips leading quantities cleanly", () => {
    expect(normalizeQueryInput("2x semi skimmed milk")).toBe("semi skimmed milk");
    expect(normalizeQueryInput("500g chicken thighs")).toBe("chicken thighs");
    expect(normalizeQueryInput("3 packs of frozen peas")).toBe("frozen peas");
  });

  it("matches exact name, exact synonym, longest multi-word phrase, and single-word token in order", () => {
    const results = matchShoppingList(
      [
        "2x semi skimmed milk",
        "zucchini",
        "big bag of frozen peas",
        "organic ripe banana",
        "unobtainium widget",
      ],
      SAMPLE_CATALOG
    );

    expect(results[0].stage).toBe("exact");
    expect(results[0].item?.name).toBe("Semi-Skimmed Milk");

    expect(results[1].stage).toBe("synonym");
    expect(results[1].item?.name).toBe("Courgettes");

    // Multi-word phrase "frozen peas" must beat single-word token "peas"
    expect(results[2].stage).toBe("phrase");
    expect(results[2].item?.name).toBe("Frozen Peas");
    expect(results[2].item?.category).toBe("Frozen");

    expect(results[3].stage).toBe("token");
    expect(results[3].item?.name).toBe("Bananas");

    expect(results[4].stage).toBe("unmatched");
    expect(results[4].item).toBeNull();
  });
});
