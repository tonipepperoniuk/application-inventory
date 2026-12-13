import {
  CATEGORY_SET,
  GENERIC_SYNONYM_BLOCKLIST,
  UNIT_SET,
  type AuditGroup,
  type AuditIssue,
  type AuditReport,
  type AuditRuleCode,
  type CatalogItem,
} from "../shared/catalog";
import { classifyItemCategory, suggestUnitForItem } from "./classifier";

// --- Recipe-noise heuristics ported from seed/catalog_lib_reference.py -------
const NOISE_START_RE =
  /^(of|to|or|and|for|with|a|an|the|in|from|all|your|some|any|each|per|pk|pkt|pkg|ctn|tb|tbs|tbsp|tsp)\b/i;

const NOISE_ANY_RE =
  /\b(ounces?|oz|scoops?|servings?|makes|tbsp?|tsp|inch|inches|sheets?|store[- ]bought|good quality|your choice|to taste|to top|drippings?|cubed|crumbled|snipped|packed|toasted|blanched|chopped|diced|minced|shredded|grated|peeled|halved|melted|softened|beaten|boiled|cooked|uncooked|leftover|homemade|optional|divided|rinsed|drained|juice of|zest of|juice from|about|approximately|plus|extra for|handful|pkt|pkg|ctn|fluid|count|pre-made|pre-prepared|made with|soup spoon|for serving|for garnish|cut into|broken into|removed|discarded|reserved|room temperature|at room temp|lukewarm|boiling water|tap water|ice water|thickly|thinly|finely|coarsely|freshly|lightly|heavily|generous|pinch|dash|drizzle|knob of|dollop|sprigs?|stalks?|cloves?|head of|bunch of|handful of|bag of|box of|can of|tin of|jar of|bottle of|slices? of|pieces? of|strips? of)\b/i;

const FOREIGN_ONLY_RE =
  /^(?:eier|eieren|huevos|oeufs|ovos|uova|melk|milch|lait|boter|burro|patate|pain|crème|creme)$/i;

const ALLOWED_CONJUNCTIONS_RE =
  /\b(salt and|fish and|mac and|bangers and|cheese and|sweet and|salt & |ready salted|pickled onion|bacon and|peas and)\b/i;

const CULINARY_REDUPLICATIONS = new Set([
  "cara",
  "mahi",
  "peri",
  "pili",
  "cous",
  "agar",
  "bon",
  "cha",
]);

const NON_ASCII_RE = /[^\x20-\x7E]/;

// Suspicious category/unit combinations
const SUSPICIOUS_UNITS_BY_CATEGORY: Record<string, Set<string>> = {
  Produce: new Set(["bottle", "spray", "tube", "roll", "tin", "can", "jar"]),
  Drinks: new Set(["loaf", "bunch", "wedge", "pair", "roll"]),
  "Beer, Wine & Spirits": new Set(["loaf", "bunch", "wedge", "pair", "roll", "punnet"]),
  Bakery: new Set(["bottle", "spray", "tube"]),
  Meat: new Set(["bottle", "spray", "loaf", "bunch", "roll"]),
  Frozen: new Set(["bottle", "spray", "bunch"]),
  Household: new Set(["loaf", "bunch", "wedge", "punnet"]),
};

const GROUP_META: Record<
  AuditRuleCode,
  { severity: "error" | "warning"; title: string; description: string }
> = {
  invalid_category: {
    severity: "error",
    title: "Invalid Category",
    description: "Category must be one of the 13 canonical Listi categories.",
  },
  invalid_unit: {
    severity: "error",
    title: "Invalid Unit",
    description: "Unit must be one of the 27 canonical Listi units.",
  },
  invalid_name_length: {
    severity: "error",
    title: "Empty or Too-Long Name",
    description: "Item names must be non-empty and at most 48 characters.",
  },
  duplicate_name: {
    severity: "error",
    title: "Duplicate Active Name",
    description:
      "Case-insensitive duplicate active item names within the same locale.",
  },
  cross_category_synonym: {
    severity: "error",
    title: "Cross-Category Synonym Collision",
    description:
      "The same synonym is claimed by active items in different categories.",
  },
  blocklisted_synonym: {
    severity: "error",
    title: "Blocklisted Generic Synonym",
    description:
      "Ultra-generic single words hijack unrelated inputs in Listi's token matcher.",
  },
  suspicious_unit: {
    severity: "warning",
    title: "Suspicious Category / Unit Pairing",
    description:
      "Unit looks unusual for the item's category (e.g. Produce with bottle/tin).",
  },
  category_mismatch: {
    severity: "warning",
    title: "Category Classifier Disagreement",
    description:
      "Keyword policy classifier suggests a different aisle — review or move with one click.",
  },
  same_category_synonym: {
    severity: "warning",
    title: "Same-Category Synonym Overlap",
    description:
      "Two active items in the same category claim the same synonym string.",
  },
  recipe_noise_name: {
    severity: "warning",
    title: "Recipe-Noise Item Name",
    description:
      "Name matches recipe-instruction heuristics (digits, prep verbs, 'or', stuttered words).",
  },
  missing_synonyms: {
    severity: "warning",
    title: "Missing Synonyms",
    description:
      "Item has no synonyms; adding singular/plural forms improves aisle matching.",
  },
  non_ascii_chars: {
    severity: "warning",
    title: "Non-ASCII Characters",
    description:
      "Item name or synonyms contain accented or non-ASCII characters worth reviewing.",
  },
};

export function hasStutteredWords(name: string): boolean {
  const words = name.trim().toLowerCase().split(/\s+/);
  for (let i = 0; i < words.length - 1; i++) {
    const w1 = words[i].replace(/s+$/, "");
    const w2 = words[i + 1].replace(/s+$/, "");
    if (w1.length >= 3 && w1 === w2 && !CULINARY_REDUPLICATIONS.has(w1)) {
      return true;
    }
  }
  return false;
}

export function isNoiseName(name: string): boolean {
  const n = name.trim();
  if (n.length < 3 || n.length > 48) {
    return true;
  }
  if (/[0-9]|--|[()[\]/\\,;:!?*]/.test(n)) {
    return true;
  }
  if (FOREIGN_ONLY_RE.test(n)) {
    return true;
  }
  if (NOISE_START_RE.test(n) || NOISE_ANY_RE.test(n)) {
    return true;
  }
  if (/\b(or|and)\b/i.test(n) && !ALLOWED_CONJUNCTIONS_RE.test(n)) {
    if (/\bor\b/i.test(n)) {
      return true;
    }
  }
  if (hasStutteredWords(n)) {
    return true;
  }
  return false;
}

export function normalizeSynonyms(synonyms: unknown): string[] {
  if (!Array.isArray(synonyms)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of synonyms) {
    if (typeof raw !== "string") continue;
    const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

export function suggestSingularPluralSynonym(name: string): string[] {
  const lower = name.trim().toLowerCase();
  if (!lower) return [];
  if (lower.endsWith("ies") && lower.length > 4) {
    return [`${lower.slice(0, -3)}y`];
  }
  if (lower.endsWith("es") && /(ch|sh|x|s|z)es$/.test(lower)) {
    return [lower.slice(0, -2)];
  }
  if (lower.endsWith("s") && !lower.endsWith("ss") && lower.length > 3) {
    return [lower.slice(0, -1)];
  }
  if (lower.endsWith("y") && !/[aeiou]y$/.test(lower)) {
    return [`${lower.slice(0, -1)}ies`];
  }
  if (/(ch|sh|x|s|z)$/.test(lower)) {
    return [`${lower}es`];
  }
  return [`${lower}s`];
}

export interface ItemValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validates a single item payload on create/update for hard structural errors.
 */
export function validateSingleItemInput(input: {
  name: string;
  category: string;
  unit: string;
  synonyms: string[];
}): ItemValidationResult {
  const errors: string[] = [];
  const trimmedName = input.name.trim();

  if (!trimmedName) {
    errors.push("Name cannot be empty.");
  } else if (trimmedName.length > 48) {
    errors.push(`Name exceeds 48 characters (${trimmedName.length}).`);
  }

  if (!CATEGORY_SET.has(input.category)) {
    errors.push(`Invalid category '${input.category}'.`);
  }

  if (!UNIT_SET.has(input.unit)) {
    errors.push(`Invalid unit '${input.unit}'.`);
  }

  for (const syn of input.synonyms) {
    const cleaned = syn.trim().toLowerCase();
    if (!cleaned) {
      errors.push("Synonyms cannot contain empty strings.");
      continue;
    }
    if (!cleaned.includes(" ") && GENERIC_SYNONYM_BLOCKLIST.has(cleaned)) {
      errors.push(
        `Synonym '${cleaned}' is a blocklisted generic single word.`
      );
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Runs the full validation & hygiene engine across all active items in a locale.
 */
export function runCatalogAudit(
  items: CatalogItem[],
  locale = "uk"
): AuditReport {
  const activeItems = items.filter((item) => item.status === "active");
  const issues: AuditIssue[] = [];

  const nameGroups = new Map<string, CatalogItem[]>();
  const synonymOwners = new Map<string, CatalogItem[]>();

  for (const item of activeItems) {
    const nameKey = item.name.trim().toLowerCase();
    const existingNameGroup = nameGroups.get(nameKey);
    if (existingNameGroup) {
      existingNameGroup.push(item);
    } else {
      nameGroups.set(nameKey, [item]);
    }

    // 1. Empty / Too-Long Name (Blocking)
    const trimmedName = item.name.trim();
    if (!trimmedName || trimmedName.length > 48) {
      issues.push({
        id: `invalid_name_length:${item.id}`,
        severity: "error",
        code: "invalid_name_length",
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        unit: item.unit,
        synonyms: item.synonyms,
        message: !trimmedName
          ? "Item name is empty."
          : `Item name is ${trimmedName.length} characters (max 48).`,
      });
    }

    // 2. Invalid Category (Blocking)
    if (!CATEGORY_SET.has(item.category)) {
      issues.push({
        id: `invalid_category:${item.id}`,
        severity: "error",
        code: "invalid_category",
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        unit: item.unit,
        synonyms: item.synonyms,
        message: `Unknown category '${item.category}'.`,
      });
    }

    // 3. Invalid Unit (Blocking)
    if (!UNIT_SET.has(item.unit)) {
      issues.push({
        id: `invalid_unit:${item.id}`,
        severity: "error",
        code: "invalid_unit",
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        unit: item.unit,
        synonyms: item.synonyms,
        message: `Unknown unit '${item.unit}'.`,
      });
    }

    // 4. Blocklisted Generic Synonym (Blocking) + collect synonym ownership
    for (const rawSyn of item.synonyms) {
      const syn = rawSyn.trim().toLowerCase();
      if (!syn) continue;

      if (!syn.includes(" ") && GENERIC_SYNONYM_BLOCKLIST.has(syn)) {
        issues.push({
          id: `blocklisted_synonym:${item.id}:${syn}`,
          severity: "error",
          code: "blocklisted_synonym",
          itemId: item.id,
          itemName: item.name,
          category: item.category,
          unit: item.unit,
          synonyms: item.synonyms,
          offendingSynonym: syn,
          message: `Generic single-word synonym '${syn}' is blocklisted.`,
        });
      }

      const owners = synonymOwners.get(syn);
      if (owners) {
        owners.push(item);
      } else {
        synonymOwners.set(syn, [item]);
      }
    }

    // --- Advisory Warnings ---

    // 5. Suspicious Category/Unit Pairing
    const suspiciousUnits = SUSPICIOUS_UNITS_BY_CATEGORY[item.category];
    if (suspiciousUnits && suspiciousUnits.has(item.unit)) {
      const suggestedUnit = suggestUnitForItem(item.name, item.category);
      issues.push({
        id: `suspicious_unit:${item.id}`,
        severity: "warning",
        code: "suspicious_unit",
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        unit: item.unit,
        synonyms: item.synonyms,
        suggestedUnit,
        message: `Unit '${item.unit}' is unusual for ${item.category} (suggested: '${suggestedUnit}').`,
      });
    }

    // 5b. Category Classifier Disagreement (ported from catalog_lib_reference.py)
    if (CATEGORY_SET.has(item.category)) {
      const predictedCategory = classifyItemCategory(item.name);
      if (predictedCategory && predictedCategory !== item.category) {
        issues.push({
          id: `category_mismatch:${item.id}`,
          severity: "warning",
          code: "category_mismatch",
          itemId: item.id,
          itemName: item.name,
          category: item.category,
          unit: item.unit,
          synonyms: item.synonyms,
          suggestedCategory: predictedCategory,
          message: `Keyword classifier suggests '${predictedCategory}' instead of '${item.category}'.`,
        });
      }
    }

    // 6. Recipe-Noise Name
    if (trimmedName && trimmedName.length <= 48 && isNoiseName(trimmedName)) {
      issues.push({
        id: `recipe_noise_name:${item.id}`,
        severity: "warning",
        code: "recipe_noise_name",
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        unit: item.unit,
        synonyms: item.synonyms,
        message: `Name '${item.name}' matches recipe-noise heuristics.`,
      });
    }

    // 7. Missing Synonyms
    if (item.synonyms.length === 0) {
      issues.push({
        id: `missing_synonyms:${item.id}`,
        severity: "warning",
        code: "missing_synonyms",
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        unit: item.unit,
        synonyms: item.synonyms,
        suggestedSynonyms: suggestSingularPluralSynonym(item.name),
        message: "No synonyms configured.",
      });
    }

    // 8. Non-ASCII Characters
    const hasNonAscii =
      NON_ASCII_RE.test(item.name) ||
      item.synonyms.some((s) => NON_ASCII_RE.test(s));
    if (hasNonAscii) {
      issues.push({
        id: `non_ascii_chars:${item.id}`,
        severity: "warning",
        code: "non_ascii_chars",
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        unit: item.unit,
        synonyms: item.synonyms,
        message: "Contains non-ASCII characters.",
      });
    }
  }

  // 9. Duplicate Active Name (Blocking)
  for (const [, dupes] of nameGroups.entries()) {
    if (dupes.length <= 1) continue;
    const allIds = dupes.map((d) => d.id);
    for (const item of dupes) {
      issues.push({
        id: `duplicate_name:${item.id}`,
        severity: "error",
        code: "duplicate_name",
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        unit: item.unit,
        synonyms: item.synonyms,
        conflictingItemIds: allIds.filter((id) => id !== item.id),
        message: `Duplicate active name '${item.name}' (${dupes.length} active entries).`,
      });
    }
  }

  // 10 & 11. Synonym Collisions (Cross-Category = Blocking, Same-Category = Warning)
  for (const [syn, owners] of synonymOwners.entries()) {
    if (owners.length <= 1) continue;
    const distinctCategories = new Set(owners.map((o) => o.category));
    const isCrossCategory = distinctCategories.size > 1;
    const code: AuditRuleCode = isCrossCategory
      ? "cross_category_synonym"
      : "same_category_synonym";
    const severity = isCrossCategory ? "error" : "warning";
    const allIds = owners.map((o) => o.id);

    for (const item of owners) {
      const others = owners
        .filter((o) => o.id !== item.id)
        .map((o) => `${o.name} (${o.category})`);
      issues.push({
        id: `${code}:${item.id}:${syn}`,
        severity,
        code,
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        unit: item.unit,
        synonyms: item.synonyms,
        offendingSynonym: syn,
        conflictingItemIds: allIds.filter((id) => id !== item.id),
        message: isCrossCategory
          ? `Synonym '${syn}' collides across categories with ${others.join(", ")}.`
          : `Synonym '${syn}' is also claimed by ${others.join(", ")}.`,
      });
    }
  }

  // Group issues by rule code, errors first then warnings
  const groupedMap = new Map<AuditRuleCode, AuditIssue[]>();
  for (const issue of issues) {
    const list = groupedMap.get(issue.code);
    if (list) {
      list.push(issue);
    } else {
      groupedMap.set(issue.code, [issue]);
    }
  }

  const ruleOrder: AuditRuleCode[] = [
    "invalid_category",
    "invalid_unit",
    "invalid_name_length",
    "duplicate_name",
    "cross_category_synonym",
    "blocklisted_synonym",
    "suspicious_unit",
    "category_mismatch",
    "same_category_synonym",
    "recipe_noise_name",
    "missing_synonyms",
    "non_ascii_chars",
  ];

  const groups: AuditGroup[] = [];
  let blockingErrorCount = 0;
  let warningCount = 0;

  for (const code of ruleOrder) {
    const groupIssues = groupedMap.get(code);
    if (!groupIssues || groupIssues.length === 0) continue;
    const meta = GROUP_META[code];
    if (meta.severity === "error") {
      blockingErrorCount += groupIssues.length;
    } else {
      warningCount += groupIssues.length;
    }
    groups.push({
      code,
      severity: meta.severity,
      title: meta.title,
      description: meta.description,
      count: groupIssues.length,
      issues: groupIssues,
    });
  }

  return {
    locale,
    totalActiveItems: activeItems.length,
    blockingErrorCount,
    warningCount,
    canPublish: blockingErrorCount === 0,
    groups,
    checkedAt: new Date().toISOString(),
  };
}
