import type { CatalogItem, MatchTestLineResult } from "../shared/catalog";

interface IndexedCatalog {
  exactName: Map<string, CatalogItem>;
  exactSynonym: Map<string, CatalogItem>;
  multiWordPhrases: Array<{ phrase: string; item: CatalogItem }>;
  singleWordTokens: Array<{ token: string; item: CatalogItem }>;
}

const LEADING_QTY_RE =
  /^(?:(?:\d+(?:\.\d+)?\s*(?:x|×|kg|g|ml|l|oz|lb|lbs|pack|packs|tin|tins|can|cans|jar|jars|bottle|bottles|bag|bags|box|boxes|bunch|bunches|loaf|loaves|pcs|pieces?)\s+(?:of\s+)?)|(?:\d+(?:\.\d+)?\s*[x×]\s*)|(?:[x×]\s*\d+\s+)|(?:\d+\s+))/i;

export function normalizeQueryInput(raw: string): string {
  let cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[-–—]/g, " ")
    .replace(/[.,;:!?()[\]{}'"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Strip up to two leading quantity prefixes (e.g. "2x 500g semi skimmed milk")
  for (let i = 0; i < 2; i++) {
    const stripped = cleaned.replace(LEADING_QTY_RE, "").trim();
    if (stripped && stripped !== cleaned) {
      cleaned = stripped;
    } else {
      break;
    }
  }

  return cleaned;
}

function normalizeTerm(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[-–—]/g, " ")
    .replace(/[.,;:!?()[\]{}'"]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function containsWholePhrase(haystack: string, needle: string): boolean {
  if (!needle || !haystack) return false;
  const paddedHaystack = ` ${haystack} `;
  const paddedNeedle = ` ${needle} `;
  return paddedHaystack.includes(paddedNeedle);
}

/**
 * Builds an in-memory index mirroring Listi's 4-stage matcher:
 * 1. Exact name
 * 2. Exact synonym
 * 3. Longest multi-word phrase contained in input
 * 4. Single-word token contained in input (longest first)
 */
export function buildMatcherIndex(items: CatalogItem[]): IndexedCatalog {
  const exactName = new Map<string, CatalogItem>();
  const exactSynonym = new Map<string, CatalogItem>();
  const multiWordMap = new Map<string, CatalogItem>();
  const singleWordMap = new Map<string, CatalogItem>();

  const activeItems = items.filter((item) => item.status === "active");

  for (const item of activeItems) {
    const normName = normalizeTerm(item.name);
    if (normName && !exactName.has(normName)) {
      exactName.set(normName, item);
      if (normName.includes(" ")) {
        if (!multiWordMap.has(normName)) multiWordMap.set(normName, item);
      } else {
        if (!singleWordMap.has(normName)) singleWordMap.set(normName, item);
      }
    }

    for (const rawSyn of item.synonyms) {
      const normSyn = normalizeTerm(rawSyn);
      if (!normSyn) continue;
      if (!exactSynonym.has(normSyn)) {
        exactSynonym.set(normSyn, item);
      }
      if (normSyn.includes(" ")) {
        if (!multiWordMap.has(normSyn)) multiWordMap.set(normSyn, item);
      } else {
        if (!singleWordMap.has(normSyn)) singleWordMap.set(normSyn, item);
      }
    }
  }

  const multiWordPhrases = Array.from(multiWordMap.entries())
    .map(([phrase, item]) => ({ phrase, item }))
    .sort((a, b) => b.phrase.length - a.phrase.length);

  const singleWordTokens = Array.from(singleWordMap.entries())
    .map(([token, item]) => ({ token, item }))
    .sort((a, b) => b.token.length - a.token.length);

  return {
    exactName,
    exactSynonym,
    multiWordPhrases,
    singleWordTokens,
  };
}

function toSummary(item: CatalogItem) {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    unit: item.unit,
    synonyms: item.synonyms,
  };
}

export function matchSingleInput(
  rawInput: string,
  index: IndexedCatalog
): MatchTestLineResult {
  const normalized = normalizeQueryInput(rawInput);

  if (!normalized) {
    return {
      input: rawInput,
      normalizedInput: normalized,
      stage: "unmatched",
      matchedText: null,
      item: null,
    };
  }

  // Stage 1: Exact name
  const exactNameMatch = index.exactName.get(normalized);
  if (exactNameMatch) {
    return {
      input: rawInput,
      normalizedInput: normalized,
      stage: "exact",
      matchedText: normalized,
      item: toSummary(exactNameMatch),
    };
  }

  // Stage 2: Exact synonym
  const exactSynMatch = index.exactSynonym.get(normalized);
  if (exactSynMatch) {
    return {
      input: rawInput,
      normalizedInput: normalized,
      stage: "synonym",
      matchedText: normalized,
      item: toSummary(exactSynMatch),
    };
  }

  // Stage 3: Longest multi-word phrase contained in input
  for (const entry of index.multiWordPhrases) {
    if (containsWholePhrase(normalized, entry.phrase)) {
      return {
        input: rawInput,
        normalizedInput: normalized,
        stage: "phrase",
        matchedText: entry.phrase,
        item: toSummary(entry.item),
      };
    }
  }

  // Stage 4: Single-word token contained in input (longest token first)
  const inputTokens = new Set(normalized.split(" "));
  for (const entry of index.singleWordTokens) {
    if (inputTokens.has(entry.token)) {
      return {
        input: rawInput,
        normalizedInput: normalized,
        stage: "token",
        matchedText: entry.token,
        item: toSummary(entry.item),
      };
    }
  }

  return {
    input: rawInput,
    normalizedInput: normalized,
    stage: "unmatched",
    matchedText: null,
    item: null,
  };
}

export function matchShoppingList(
  lines: string[],
  items: CatalogItem[]
): MatchTestLineResult[] {
  const index = buildMatcherIndex(items);
  return lines
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => matchSingleInput(line, index));
}
