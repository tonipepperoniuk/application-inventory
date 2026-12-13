export const CATEGORIES = [
  "Produce",
  "Bakery",
  "Dairy",
  "Meat",
  "Pantry",
  "Breakfast",
  "Snacks",
  "Drinks",
  "Beer, Wine & Spirits",
  "Frozen",
  "Household",
  "Personal Care",
  "Baby & Pet",
] as const;

export type CatalogCategory = (typeof CATEGORIES)[number];

export const CATEGORY_SET = new Set<string>(CATEGORIES);

export const UNITS = [
  "pcs",
  "bottle",
  "kg",
  "pack",
  "pot",
  "box",
  "loaf",
  "can",
  "bag",
  "jar",
  "tub",
  "punnet",
  "block",
  "roll",
  "carton",
  "multipack",
  "tube",
  "bunch",
  "wedge",
  "bar",
  "pouch",
  "ball",
  "spray",
  "pair",
  "tin",
  "tray",
  "sachet",
] as const;

export type CatalogUnit = (typeof UNITS)[number];

export const UNIT_SET = new Set<string>(UNITS);

export const GENERIC_SYNONYM_BLOCKLIST = new Set<string>([
  "sauce",
  "oil",
  "cream",
  "mix",
  "food",
  "fresh",
  "pack",
  "box",
  "bag",
  "tin",
  "can",
  "jar",
  "bottle",
  "frozen",
  "dried",
  "ground",
  "whole",
  "organic",
  "free",
  "range",
  "large",
  "small",
  "medium",
  "light",
  "dark",
  "white",
  "red",
  "green",
  "black",
  "brown",
  "sweet",
  "hot",
  "cold",
  "plain",
  "natural",
  "classic",
  "original",
  "mini",
  "extra",
  "salt",
  "powder",
  "juice",
  "water",
  "milk",
  "butter",
  "cheese",
  "meat",
  "fish",
  "chocolate",
  "sugar",
  "drink",
  "snack",
  "spread",
  "dip",
  "soup",
  "bread",
  "cake",
  "roll",
  "rolls",
  "bar",
  "bars",
  "pie",
  "wine",
  "beer",
  "tea",
  "coffee",
  "cleaner",
  "spray",
  "wash",
  "wipes",
  "liquid",
  "paper",
  "bags",
  "set",
  "kit",
  "gel",
  "tablets",
]);

export type ItemStatus = "active" | "archived";

export interface CatalogItem {
  id: number;
  locale: string;
  name: string;
  category: string;
  unit: string;
  synonyms: string[];
  status: ItemStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

export interface PublishedCatalogItem {
  name: string;
  category: CatalogCategory;
  unit: CatalogUnit;
  synonyms: string[];
}

export type AuditSeverity = "error" | "warning";

export type AuditRuleCode =
  | "invalid_category"
  | "invalid_unit"
  | "duplicate_name"
  | "cross_category_synonym"
  | "blocklisted_synonym"
  | "invalid_name_length"
  | "suspicious_unit"
  | "category_mismatch"
  | "same_category_synonym"
  | "recipe_noise_name"
  | "missing_synonyms"
  | "non_ascii_chars";

export interface AuditIssue {
  id: string;
  severity: AuditSeverity;
  code: AuditRuleCode;
  itemId: number;
  itemName: string;
  category: string;
  unit: string;
  synonyms: string[];
  message: string;
  offendingSynonym?: string;
  suggestedCategory?: CatalogCategory;
  suggestedUnit?: CatalogUnit;
  suggestedSynonyms?: string[];
  conflictingItemIds?: number[];
}

export interface AuditGroup {
  code: AuditRuleCode;
  severity: AuditSeverity;
  title: string;
  description: string;
  count: number;
  issues: AuditIssue[];
}

export interface AuditReport {
  locale: string;
  totalActiveItems: number;
  blockingErrorCount: number;
  warningCount: number;
  canPublish: boolean;
  groups: AuditGroup[];
  checkedAt: string;
}

export type MatchStage = "exact" | "synonym" | "phrase" | "token" | "unmatched";

export interface MatchTestLineResult {
  input: string;
  normalizedInput: string;
  stage: MatchStage;
  matchedText: string | null;
  item: {
    id: number;
    name: string;
    category: string;
    unit: string;
    synonyms: string[];
  } | null;
}

export interface MatchTestResponse {
  locale: string;
  totalLines: number;
  matchedCount: number;
  results: MatchTestLineResult[];
}

export interface CatalogRelease {
  id: number;
  locale: string;
  version: number;
  schemaVersion: number;
  itemCount: number;
  synonymCount: number;
  rawBytes: number;
  gzipBytes: number;
  sha256: string;
  r2Key: string;
  publicUrl: string;
  releaseNotes: string;
  publishedBy: string;
  publishedAt: string;
  isLive: boolean;
}

export interface PendingChangeEntry {
  itemId: number | null;
  action: string;
  itemName: string;
  before: Partial<CatalogItem> | null;
  after: Partial<CatalogItem> | null;
  actorEmail: string;
  createdAt: string;
}

export interface PendingDiffSummary {
  totalChanges: number;
  addedCount: number;
  modifiedCount: number;
  archivedCount: number;
  restoredCount: number;
  changes: PendingChangeEntry[];
}

export interface ReleasesResponse {
  locale: string;
  liveRelease: CatalogRelease | null;
  releases: CatalogRelease[];
  pendingDiff: PendingDiffSummary;
}

export interface HealthResponse {
  ok: boolean;
  environment: string;
  authMode: "development-bypass" | "cloudflare-access";
  principalEmail: string;
  locale: string;
  activeItemCount: number;
  archivedItemCount: number;
  liveRelease: CatalogRelease | null;
  unpublishedChangeCount: number;
  cdnPublicBaseUrl: string;
}

export interface ItemsListResponse {
  items: CatalogItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  categoryCounts: Record<string, number>;
  unitCounts: Record<string, number>;
}

export interface ManifestLocaleEntry {
  version: number;
  url: string;
  sha256: string;
  itemCount: number;
  gzipBytes: number;
  publishedAt: string;
}

export interface CatalogManifest {
  schemaVersion: number;
  updatedAt: string;
  locales: Record<string, ManifestLocaleEntry>;
}
