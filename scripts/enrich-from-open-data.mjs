#!/usr/bin/env node
/**
 * Repeatable offline catalog enrichment & hygiene diff script.
 *
 * Downloads two free, legally clean public datasets:
 *   1. UK CoFID (McCance & Widdowson's Composition of Foods Integrated Dataset, GOV.UK OGL)
 *   2. Open Food Facts Categories Taxonomy (categories.full.json, ODbL)
 *
 * Compares them against your D1 catalog (local, remote, or seed JSON) and outputs
 * a reviewable JSON diff + Markdown report of:
 *   - Missing UK staples (cleaned, deduplicated, noise-filtered)
 *   - Unit fixes (backed by Open Food Facts parent taxonomy + category/name unit heuristics)
 *   - Clean synonym additions (UK/US alternates & singular/plural, strictly blocklist & collision safe)
 *
 * Usage:
 *   node scripts/enrich-from-open-data.mjs --source=local
 *   node scripts/enrich-from-open-data.mjs --source=remote
 *   node scripts/enrich-from-open-data.mjs --source=seed --refresh-cache
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";

const DB_NAME = "effloresce-catalog-db";
const LOCALE = "uk";
const OFF_CATEGORIES_URL =
  "https://static.openfoodfacts.org/data/taxonomies/categories.full.json";
const GOV_UK_COFID_API_URL =
  "https://www.gov.uk/api/content/government/publications/composition-of-foods-integrated-dataset-cofid";
const FALLBACK_COFID_XLSX_URL =
  "https://assets.publishing.service.gov.uk/media/60538b91e90e07527df82ae4/McCance_Widdowsons_Composition_of_Foods_Integrated_Dataset_2021..xlsx";

const USER_AGENT = "EffloresceCatalogCMS/1.0 (https://efflorescelabs.com)";

// Canonical blocklist matching shared/catalog.ts
const GENERIC_SYNONYM_BLOCKLIST = new Set([
  "sauce", "oil", "cream", "mix", "food", "fresh", "pack", "box", "bag", "tin", "can",
  "jar", "bottle", "frozen", "dried", "ground", "whole", "organic", "free", "range",
  "large", "small", "medium", "light", "dark", "white", "red", "green", "black", "brown",
  "sweet", "hot", "cold", "plain", "natural", "classic", "original", "mini", "extra",
  "salt", "powder", "juice", "water", "milk", "butter", "cheese", "meat", "fish",
  "chocolate", "sugar", "drink", "snack", "spread", "dip", "soup", "bread", "cake",
  "roll", "rolls", "bar", "bars", "pie", "wine", "beer", "tea", "coffee", "cleaner",
  "spray", "wash", "wipes", "liquid", "paper", "bags", "set", "kit", "gel", "tablets",
  "fruit", "fruits", "vegetable", "vegetables", "foods", "drinks", "beverages", "products",
]);

const SUSPICIOUS_UNITS_BY_CATEGORY = {
  Produce: new Set(["bottle", "spray", "tube", "roll", "tin", "can", "jar"]),
  Drinks: new Set(["loaf", "bunch", "wedge", "pair", "roll"]),
  "Beer, Wine & Spirits": new Set(["loaf", "bunch", "wedge", "pair", "roll", "punnet"]),
  Bakery: new Set(["bottle", "spray", "tube"]),
  Meat: new Set(["bottle", "spray", "loaf", "bunch", "roll"]),
  Frozen: new Set(["bottle", "spray", "bunch"]),
  Household: new Set(["loaf", "bunch", "wedge", "punnet"]),
};

const COFID_GROUP_TO_CATEGORY = {
  AA: "Pantry",      // Flours, grains, pasta, rice
  AB: "Bakery",      // Bread
  AC: "Breakfast",   // Breakfast cereals
  AD: "Bakery",      // Biscuits/cakes/pastries
  AE: "Bakery",
  AF: "Bakery",
  AG: "Bakery",
  AI: "Breakfast",
  AK: "Snacks",
  AM: "Snacks",
  AN: "Bakery",
  AO: "Bakery",
  AS: "Bakery",
  BA: "Dairy",       // Milks
  BC: "Dairy",       // Creams
  BF: "Dairy",       // Cheeses
  BH: "Dairy",       // Yogurts
  BL: "Dairy",       // Cheese/dairy
  BN: "Dairy",       // Dairy desserts
  BP: "Frozen",      // Ice creams
  CA: "Dairy",       // Eggs
  CD: "Dairy",
  DA: "Produce",     // Potatoes
  DB: "Pantry",      // Beans & pulses
  DF: "Produce",     // Vegetables
  DG: "Produce",     // Vegetables
  DI: "Pantry",      // Vegetable dishes
  DR: "Produce",
  FA: "Produce",     // Fruit
  FC: "Drinks",      // Fruit juices
  GA: "Pantry",      // Nuts and seeds
  H: "Pantry",       // Herbs and spices
  JA: "Meat",        // White fish
  JC: "Meat",        // Fatty fish
  JK: "Meat",        // Crustacea
  JM: "Meat",        // Molluscs
  JR: "Meat",        // Fish products
  MA: "Meat",        // Bacon & ham
  MAC: "Meat",       // Beef
  MAE: "Meat",       // Lamb
  MAG: "Meat",       // Pork
  MAI: "Meat",       // Veal / other meat
  MC: "Meat",        // Poultry
  ME: "Meat",        // Game
  MG: "Meat",        // Offal
  MI: "Meat",        // Meat products
  MR: "Meat",
  OA: "Dairy",       // Butter / fats
  OB: "Dairy",       // Margarine / spreads
  OC: "Pantry",      // Oils
  PA: "Drinks",      // Soft drinks
  PC: "Drinks",
  PE: "Breakfast",   // Tea / coffee / cocoa
  QA: "Beer, Wine & Spirits", // Beers
  QC: "Beer, Wine & Spirits", // Ciders
  QE: "Beer, Wine & Spirits", // Wines
  QG: "Beer, Wine & Spirits", // Fortified wines
  QI: "Beer, Wine & Spirits", // Spirits
  QK: "Beer, Wine & Spirits", // Liqueurs
  SC: "Pantry",      // Sugars / preserves
  SE: "Snacks",      // Chocolate confectionery
  SN: "Snacks",      // Non-chocolate confectionery
  SNB: "Snacks",     // Crisps & savoury snacks
  WA: "Pantry",      // Soups
  WC: "Pantry",      // Sauces
  WCG: "Pantry",     // Pickles & chutneys
  WE: "Pantry",      // Misc condiments
};

const NOISE_RE =
  /[0-9]|--|[()[\]/\\;:!?*]|\b(homemade|retail|takeaway|restaurant|fast food|average|weighed with|edible portion|as purchased|as served|boiled|steamed|stewed|fried|grilled|roasted|baked|braised|poached|microwaved|reheated|casseroled|simmered|drained|unsalted water|salted water|flesh only|skin only|lean and fat|lean only|separable fat|raw and cooked|made up with|semi-skimmed milk|whole milk|water only|estimated|fortified|unfortified|composite)\b/i;

function parseArgs() {
  const opts = {
    source: "local",
    cacheDir: path.resolve(process.cwd(), ".wrangler/tmp/open-data-cache"),
    out: path.resolve(process.cwd(), ".wrangler/tmp/enrichment-diff.json"),
    refreshCache: false,
    maxStaples: 250,
    maxSynonyms: 500,
  };
  for (const arg of process.argv.slice(2)) {
    if (arg.startsWith("--source=")) opts.source = arg.slice("--source=".length);
    else if (arg.startsWith("--cache-dir="))
      opts.cacheDir = path.resolve(process.cwd(), arg.slice("--cache-dir=".length));
    else if (arg.startsWith("--out="))
      opts.out = path.resolve(process.cwd(), arg.slice("--out=".length));
    else if (arg === "--refresh-cache") opts.refreshCache = true;
    else if (arg.startsWith("--max-staples="))
      opts.maxStaples = Number.parseInt(arg.slice("--max-staples=".length), 10) || 250;
    else if (arg.startsWith("--max-synonyms="))
      opts.maxSynonyms = Number.parseInt(arg.slice("--max-synonyms=".length), 10) || 500;
  }
  return opts;
}

// --- Pure-Node ZIP extractor for .xlsx files (zero external npm deps) --------
function extractZipEntries(buffer, targetNames) {
  const want = new Set(targetNames);
  const results = new Map();

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Invalid XLSX/ZIP archive: EOCD not found");
  }

  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);

  let offset = centralDirOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const fileNameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const fileName = buffer.toString("utf8", offset + 46, offset + 46 + fileNameLength);

    if (want.has(fileName)) {
      const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
      const content =
        compressionMethod === 8
          ? zlib.inflateRawSync(compressed)
          : compressionMethod === 0
            ? compressed
            : Buffer.alloc(0);
      results.set(fileName, content.toString("utf8"));
    }

    offset += 46 + fileNameLength + extraLength + commentLength;
  }

  return results;
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function parseCofidXlsx(xlsxBuffer) {
  const entries = extractZipEntries(xlsxBuffer, [
    "xl/sharedStrings.xml",
    "xl/worksheets/sheet4.xml",
  ]);
  const sharedStringsXml = entries.get("xl/sharedStrings.xml");
  const sheetXml = entries.get("xl/worksheets/sheet4.xml");
  if (!sharedStringsXml || !sheetXml) {
    throw new Error("Could not find sharedStrings.xml or sheet4.xml in CoFID XLSX");
  }

  // Parse shared strings
  const sharedStrings = [];
  const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
  let siMatch;
  while ((siMatch = siRe.exec(sharedStringsXml)) !== null) {
    let text = "";
    let tMatch;
    while ((tMatch = tRe.exec(siMatch[1])) !== null) {
      text += decodeXmlEntities(tMatch[1]);
    }
    sharedStrings.push(text);
  }

  // Parse rows from 1.3 Proximates (col A = Food Code, col B = Food Name, col D = Group)
  const records = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
  let rowMatch;
  let rowIndex = 0;

  while ((rowMatch = rowRe.exec(sheetXml)) !== null) {
    rowIndex++;
    if (rowIndex <= 3) continue; // skip headers

    let foodName = "";
    let group = "";
    let cellMatch;
    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
      const attrs = cellMatch[1];
      const refMatch = attrs.match(/r="([A-Z]+)\d+"/);
      if (!refMatch) continue;
      const col = refMatch[1];
      if (col !== "B" && col !== "D") continue;

      const vMatch = cellMatch[2].match(/<v>([\s\S]*?)<\/v>/);
      if (!vMatch) continue;
      const isShared = /t="s"/.test(attrs);
      const val = isShared
        ? sharedStrings[Number.parseInt(vMatch[1], 10)] || ""
        : decodeXmlEntities(vMatch[1]);

      if (col === "B") foodName = val.trim();
      else if (col === "D") group = val.trim();
    }

    if (foodName && group) {
      records.push({ foodName, group });
    }
  }

  return records;
}

// --- Load current catalog from local D1, remote D1, or seed JSON -------------
function loadCurrentCatalog(source) {
  if (source === "seed") {
    const seedPath = path.resolve(process.cwd(), "seed/grocery_catalog_uk.json");
    const raw = JSON.parse(fs.readFileSync(seedPath, "utf8"));
    return raw.map((item, idx) => ({
      id: idx + 1,
      name: String(item.name || "").trim(),
      category: String(item.category || "").trim(),
      unit: String(item.unit || "").trim(),
      synonyms: Array.isArray(item.synonyms) ? item.synonyms : [],
    }));
  }

  const targetFlag = source === "remote" ? "--remote" : "--local";
  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const out = execFileSync(
    npxCmd,
    [
      "wrangler",
      "d1",
      "execute",
      DB_NAME,
      targetFlag,
      "--json",
      "--command",
      `SELECT id, name, category, unit, synonyms_json FROM catalog_items WHERE locale = '${LOCALE}' AND status = 'active' ORDER BY id ASC;`,
    ],
    { encoding: "utf8", maxBuffer: 50 * 1024 * 1024 }
  );

  const parsed = JSON.parse(out);
  const rows = parsed?.[0]?.results || [];
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name || "").trim(),
    category: String(r.category || "").trim(),
    unit: String(r.unit || "").trim(),
    synonyms: safeParseArray(r.synonyms_json),
  }));
}

function safeParseArray(raw) {
  try {
    const p = JSON.parse(raw);
    return Array.isArray(p) ? p.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function fetchWithCache(url, cachePath, refreshCache) {
  if (!refreshCache && fs.existsSync(cachePath)) {
    console.log(`Using cached ${path.basename(cachePath)}`);
    return fs.readFileSync(cachePath);
  }
  console.log(`Downloading ${url}...`);
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, buf);
  return buf;
}

async function resolveCofidUrl() {
  try {
    const res = await fetch(GOV_UK_COFID_API_URL, {
      headers: { "User-Agent": USER_AGENT },
    });
    if (!res.ok) return FALLBACK_COFID_XLSX_URL;
    const data = await res.json();
    const attachments = data?.details?.attachments || [];
    const mainSheet = attachments.find(
      (a) =>
        typeof a.url === "string" &&
        a.url.endsWith(".xlsx") &&
        /integrated/i.test(a.title || a.url)
    );
    return mainSheet?.url || FALLBACK_COFID_XLSX_URL;
  } catch {
    return FALLBACK_COFID_XLSX_URL;
  }
}

function toTitleCase(str) {
  const minor = new Set(["and", "of", "in", "with", "for", "the", "a", "an", "on"]);
  return str
    .trim()
    .split(/\s+/)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && minor.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function suggestUnit(name, category, offParents = []) {
  const n = name.toLowerCase();
  const parentStr = offParents.join(" ").toLowerCase();

  if (/\b(canned|tinned)\b/.test(n) || parentStr.includes("en:canned-")) {
    return { unit: "tin", reason: "Canned/tinned item" };
  }
  if (parentStr.includes("en:jarred-")) {
    return { unit: "jar", reason: "OFF taxonomy indicates jarred packaging" };
  }

  if (category === "Produce") {
    if (
      /\b(?:strawberr(?:y|ies)|blueberr(?:y|ies)|raspberr(?:y|ies)|blackberr(?:y|ies)|berr(?:y|ies)|cherr(?:y|ies)|grapes?|mushrooms?|cherry tomato(?:es)?|plum tomato(?:es)?)\b/.test(
        n
      )
    ) {
      return { unit: "punnet", reason: "Produce berries/mushrooms/grapes" };
    }
    if (
      /\b(?:bananas?|spring onions?|coriander|parsley|basil|mint|thyme|rosemary|sage|dill|chives|tarragon|herbs?|asparagus|radish(?:es)?|watercress)\b/.test(
        n
      )
    ) {
      return { unit: "bunch", reason: "Produce bunched herbs/bananas" };
    }
    if (/\b(?:spinach|rocket|salad|kale|potatoes|carrots|onions|sprouts)\b/.test(n)) {
      return { unit: "bag", reason: "Bagged produce staple" };
    }
    return { unit: "pcs", reason: "Fresh produce piece" };
  }

  if (category === "Beer, Wine & Spirits") {
    if (/\b(?:can|cans|lager|beer|ale|stout|ipa|cider|seltzer|shandy)\b/.test(n)) {
      return { unit: "can", reason: "Canned beer/cider" };
    }
    return { unit: "bottle", reason: "Bottled wine/spirits" };
  }

  if (category === "Drinks") {
    if (/\b(?:juice|smoothie|coconut water)\b/.test(n)) {
      return { unit: "carton", reason: "Juice/smoothie carton" };
    }
    return { unit: "bottle", reason: "Bottled drink" };
  }

  if (category === "Bakery") {
    if (/\b(?:bread|loaf|sourdough|bloomer|brioche|baguette|ciabatta)\b/.test(n)) {
      return { unit: "loaf", reason: "Bakery loaf" };
    }
    return { unit: "pack", reason: "Bakery pack" };
  }

  if (category === "Meat") {
    if (/\b(?:mince|steak|thigh|breast|fillet|roast|shoulder|brisket)\b/.test(n)) {
      return { unit: "kg", reason: "Fresh meat cut" };
    }
    return { unit: "pack", reason: "Meat pack" };
  }

  if (category === "Frozen") {
    if (/\b(?:ice[- ]cream|sorbet|gelato)\b/.test(n)) {
      return { unit: "tub", reason: "Frozen dessert tub" };
    }
    if (/\b(?:peas|chips|sweetcorn|berries|veg|prawns)\b/.test(n)) {
      return { unit: "bag", reason: "Frozen bag" };
    }
    return { unit: "pack", reason: "Frozen pack" };
  }

  if (category === "Dairy") {
    if (/\b(?:yogh?urt|cream|cr[eè]me|hummus|houmous|dip)\b/.test(n)) {
      return { unit: "pot", reason: "Chilled dairy pot" };
    }
    if (/\b(?:milk|kefir)\b/.test(n)) {
      return { unit: "bottle", reason: "Milk bottle" };
    }
    if (/\b(?:butter|cheddar|cheese|feta|halloumi)\b/.test(n)) {
      return { unit: "block", reason: "Dairy block" };
    }
    return { unit: "pack", reason: "Dairy pack" };
  }

  return { unit: "pack", reason: "Category default" };
}

function cleanCofidName(rawName) {
  let name = rawName.trim();
  // Drop entries that look like lab/cooked/composite preparations
  if (NOISE_RE.test(name)) return null;

  // Strip benign raw/fresh/canned trailing qualifiers cleanly
  const isCanned = /,\s*(?:canned|tinned)\b/i.test(name);
  const isDried = /,\s*dried\b/i.test(name);
  const isFrozen = /,\s*frozen\b/i.test(name);

  // Take the primary food phrase before the first comma if trailing qualifiers are descriptive
  const parts = name.split(",").map((p) => p.trim()).filter(Boolean);
  let base = parts[0];

  // If 2nd part is a useful modifier like "white", "brown", "smoked", "unsalted", prepend it
  if (
    parts.length === 2 &&
    /^(?:white|brown|wholemeal|red|green|black|yellow|smoked|unsalted|salted|skimmed|semi-skimmed|sweet|sour|fresh|raw)$/i.test(
      parts[1]
    )
  ) {
    if (!/^(?:raw|fresh)$/i.test(parts[1])) {
      base = `${parts[1]} ${base}`;
    }
  } else if (parts.length > 2) {
    return null; // Too specific/scientific for a shopping list staple
  }

  if (isCanned && !/^canned|tinned/i.test(base)) base = `Canned ${base}`;
  else if (isFrozen && !/^frozen/i.test(base)) base = `Frozen ${base}`;
  else if (isDried && !/^dried/i.test(base)) base = `Dried ${base}`;

  base = base.replace(/\s+/g, " ").trim();
  if (base.length < 3 || base.length > 42) return null;
  if (NOISE_RE.test(base)) return null;
  if (/,/.test(base)) return null;

  return toTitleCase(base);
}

function isSafeSynonym(syn, itemNameLower, existingAllTerms) {
  const cleaned = syn.trim().toLowerCase().replace(/\s+/g, " ");
  if (!cleaned || cleaned.length < 3 || cleaned.length > 48) return false;
  if (cleaned === itemNameLower) return false;
  if (/[0-9]|--|[()[\]/\\,;:!?*]/.test(cleaned)) return false;
  if (!cleaned.includes(" ") && GENERIC_SYNONYM_BLOCKLIST.has(cleaned)) return false;
  if (existingAllTerms.has(cleaned)) return false;
  return true;
}

async function main() {
  const opts = parseArgs();
  console.log(`Loading current catalog from --source=${opts.source}...`);
  const catalog = loadCurrentCatalog(opts.source);
  console.log(`Loaded ${catalog.length.toLocaleString("en-US")} active items.`);

  // Build fast lookup indexes of current catalog
  const itemByLowerName = new Map();
  const allKnownTerms = new Set();
  for (const item of catalog) {
    const nl = item.name.toLowerCase();
    itemByLowerName.set(nl, item);
    allKnownTerms.add(nl);
    for (const s of item.synonyms) {
      allKnownTerms.add(s.toLowerCase());
    }
  }

  // 1. Download & parse Open Food Facts categories.full.json
  const offBuf = await fetchWithCache(
    OFF_CATEGORIES_URL,
    path.join(opts.cacheDir, "off-categories-full.json"),
    opts.refreshCache
  );
  const offData = JSON.parse(offBuf.toString("utf8"));
  const offEntries = Object.entries(offData).filter(
    ([key, val]) => key.startsWith("en:") && val?.name?.en
  );
  console.log(
    `Parsed ${offEntries.length.toLocaleString("en-US")} English Open Food Facts taxonomy entries.`
  );

  // Index OFF entries by normalized English name & synonyms
  const offByTerm = new Map();
  for (const [key, val] of offEntries) {
    const enName = String(val.name.en).trim().toLowerCase();
    const enSyns = Array.isArray(val.synonyms?.en) ? val.synonyms.en : [];
    const parents = Array.isArray(val.parents) ? val.parents : [];
    const record = { key, enName, enSyns, parents };
    if (!offByTerm.has(enName)) offByTerm.set(enName, record);
    for (const syn of enSyns) {
      const sl = String(syn).trim().toLowerCase();
      if (sl && !offByTerm.has(sl)) offByTerm.set(sl, record);
    }
  }

  // 2. Download & parse UK CoFID 2021 XLSX
  const cofidUrl = await resolveCofidUrl();
  const cofidBuf = await fetchWithCache(
    cofidUrl,
    path.join(opts.cacheDir, "uk-cofid-2021.xlsx"),
    opts.refreshCache
  );
  const cofidRows = parseCofidXlsx(cofidBuf);
  console.log(
    `Parsed ${cofidRows.length.toLocaleString("en-US")} UK CoFID food entries.`
  );

  // --- Diff 1: Unit Fixes ---
  const unitFixes = [];
  for (const item of catalog) {
    const suspiciousSet = SUSPICIOUS_UNITS_BY_CATEGORY[item.category];
    if (!suspiciousSet || !suspiciousSet.has(item.unit)) continue;
    const offMatch = offByTerm.get(item.name.toLowerCase());
    const rec = suggestUnit(item.name, item.category, offMatch?.parents || []);
    if (rec.unit !== item.unit) {
      unitFixes.push({
        id: item.id,
        name: item.name,
        category: item.category,
        currentUnit: item.unit,
        suggestedUnit: rec.unit,
        reason: rec.reason,
        source: offMatch ? "off-taxonomy+heuristic" : "heuristic",
      });
    }
  }

  // --- Diff 2: Clean Synonym Additions from Open Food Facts ---
  const synonymAdditions = [];
  const claimedNewSynonyms = new Set(allKnownTerms);

  for (const item of catalog) {
    if (synonymAdditions.length >= opts.maxSynonyms) break;
    const nl = item.name.toLowerCase();
    const offMatch = offByTerm.get(nl);
    if (!offMatch) continue;

    const candidates = [offMatch.enName, ...offMatch.enSyns];
    const additions = [];
    for (const cand of candidates) {
      const cleaned = String(cand).trim().toLowerCase().replace(/\s+/g, " ");
      if (!isSafeSynonym(cleaned, nl, claimedNewSynonyms)) continue;
      claimedNewSynonyms.add(cleaned);
      additions.push(cleaned);
    }

    if (additions.length > 0) {
      synonymAdditions.push({
        id: item.id,
        name: item.name,
        category: item.category,
        existingSynonyms: item.synonyms,
        addSynonyms: additions,
        source: `openfoodfacts:${offMatch.key}`,
      });
    }
  }

  // --- Diff 3: Missing UK Staples from UK CoFID ---
  const missingUkStaples = [];
  const seenCandidates = new Set(allKnownTerms);

  for (const row of cofidRows) {
    if (missingUkStaples.length >= opts.maxStaples) break;
    const cleanedName = cleanCofidName(row.foodName);
    if (!cleanedName) continue;
    const lower = cleanedName.toLowerCase();

    // Check singular/plural overlap against existing catalog
    const altPlural = lower.endsWith("s") ? lower.slice(0, -1) : `${lower}s`;
    if (seenCandidates.has(lower) || seenCandidates.has(altPlural)) continue;

    const category = COFID_GROUP_TO_CATEGORY[row.group];
    if (!category) continue;

    const offMatch = offByTerm.get(lower);
    const { unit } = suggestUnit(cleanedName, category, offMatch?.parents || []);

    const synonyms = [];
    if (offMatch) {
      for (const s of offMatch.enSyns) {
        const sl = String(s).trim().toLowerCase();
        if (isSafeSynonym(sl, lower, claimedNewSynonyms)) {
          claimedNewSynonyms.add(sl);
          synonyms.push(sl);
        }
      }
    }

    seenCandidates.add(lower);
    missingUkStaples.push({
      name: cleanedName,
      category,
      unit,
      synonyms,
      source: `uk-cofid:${row.group}`,
      rawCofidName: row.foodName,
    });
  }

  const diffReport = {
    generatedAt: new Date().toISOString(),
    locale: LOCALE,
    source: opts.source,
    catalogCount: catalog.length,
    summary: {
      unitFixesCount: unitFixes.length,
      synonymAdditionsCount: synonymAdditions.length,
      missingUkStaplesCount: missingUkStaples.length,
    },
    unitFixes,
    synonymAdditions,
    missingUkStaples,
  };

  fs.mkdirSync(path.dirname(opts.out), { recursive: true });
  fs.writeFileSync(opts.out, `${JSON.stringify(diffReport, null, 2)}\n`, "utf8");

  // Also write a concise Markdown review report alongside the JSON diff
  const mdPath = opts.out.replace(/\.json$/i, ".md");
  const mdLines = [
    `# Catalog Open-Data Enrichment Diff (${LOCALE.toUpperCase()})`,
    ``,
    `Generated: ${diffReport.generatedAt} · Baseline: ${catalog.length.toLocaleString("en-US")} active items (\`--source=${opts.source}\`)`,
    ``,
    `## Summary`,
    `- **Unit fixes proposed:** ${unitFixes.length}`,
    `- **Synonym additions proposed (Open Food Facts):** ${synonymAdditions.length}`,
    `- **Missing UK staples proposed (UK CoFID):** ${missingUkStaples.length}`,
    ``,
    `## Sample Unit Fixes (first 20)`,
    `| Item | Category | Current | Suggested | Reason |`,
    `| :--- | :--- | :--- | :--- | :--- |`,
    ...unitFixes
      .slice(0, 20)
      .map(
        (u) =>
          `| ${u.name} | ${u.category} | \`${u.currentUnit}\` | \`${u.suggestedUnit}\` | ${u.reason} |`
      ),
    ``,
    `## Sample Synonym Additions (first 20)`,
    `| Item | Category | Add Synonyms | Source |`,
    `| :--- | :--- | :--- | :--- |`,
    ...synonymAdditions
      .slice(0, 20)
      .map(
        (s) =>
          `| ${s.name} | ${s.category} | ${s.addSynonyms.map((x) => `\`${x}\``).join(", ")} | \`${s.source}\` |`
      ),
    ``,
    `## Sample Missing UK Staples (first 25)`,
    `| Proposed Name | Category | Unit | Raw CoFID Entry |`,
    `| :--- | :--- | :--- | :--- |`,
    ...missingUkStaples
      .slice(0, 25)
      .map(
        (m) =>
          `| ${m.name} | ${m.category} | \`${m.unit}\` | ${m.rawCofidName} |`
      ),
    ``,
  ];
  fs.writeFileSync(mdPath, mdLines.join("\n"), "utf8");

  console.log(`\nEnrichment diff complete:`);
  console.log(`  Unit fixes:         ${unitFixes.length}`);
  console.log(`  Synonym additions:  ${synonymAdditions.length}`);
  console.log(`  Missing UK staples: ${missingUkStaples.length}`);
  console.log(`  JSON diff:          ${opts.out}`);
  console.log(`  Markdown report:    ${mdPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
