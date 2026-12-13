#!/usr/bin/env node
/**
 * Idempotent D1 seed script for Effloresce Labs Catalog CMS.
 *
 * Reads seed/grocery_catalog_uk.json, generates chunked SQL upsert batches,
 * and executes them against Cloudflare D1 (--local or --remote).
 *
 * Usage:
 *   node scripts/seed-d1.mjs --local
 *   node scripts/seed-d1.mjs --remote
 *   node scripts/seed-d1.mjs --sql-only   # writes .wrangler/tmp/seed-uk.sql without executing
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

const rawArgs = process.argv.slice(2);
const args = new Set(rawArgs);
const isRemote = args.has("--remote");
const isLocal = args.has("--local") || !isRemote;
const sqlOnly = args.has("--sql-only");
const localeArg = rawArgs.find((a) => a.startsWith("--locale="));
const LOCALE = localeArg ? localeArg.slice("--locale=".length).trim().toLowerCase() : "uk";

const DB_NAME = "effloresce-catalog-db";
const SEED_PATH = path.resolve(process.cwd(), `seed/grocery_catalog_${LOCALE}.json`);
const BATCH_SIZE = 200;

function escapeSql(value) {
  return String(value).replace(/'/g, "''");
}

function buildBatchSql(items) {
  const statements = [];
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const chunk = items.slice(i, i + BATCH_SIZE);
    const values = chunk
      .map((item) => {
        const name = String(item.name || "").trim();
        const nameLower = name.toLowerCase();
        const category = String(item.category || "").trim();
        const unit = String(item.unit || "").trim();
        const synonyms = Array.isArray(item.synonyms)
          ? item.synonyms.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
          : [];
        const synonymsJson = JSON.stringify(synonyms);
        return `('${escapeSql(LOCALE)}', '${escapeSql(name)}', '${escapeSql(nameLower)}', '${escapeSql(category)}', '${escapeSql(unit)}', '${escapeSql(synonymsJson)}', 'active', '', 'seed')`;
      })
      .join(",\n");

    statements.push(
      `INSERT INTO catalog_items (locale, name, name_lower, category, unit, synonyms_json, status, notes, updated_by)
VALUES
${values}
ON CONFLICT(locale, name_lower) DO UPDATE SET
  name = excluded.name,
  category = excluded.category,
  unit = excluded.unit,
  synonyms_json = excluded.synonyms_json,
  status = 'active',
  updated_at = datetime('now'),
  updated_by = 'seed';`
    );
  }
  return statements;
}

function main() {
  if (!fs.existsSync(SEED_PATH)) {
    console.error(`Seed file not found: ${SEED_PATH}`);
    process.exit(1);
  }

  const raw = JSON.parse(fs.readFileSync(SEED_PATH, "utf8"));
  if (!Array.isArray(raw)) {
    console.error("Expected an array in grocery_catalog_uk.json");
    process.exit(1);
  }

  // Deduplicate by case-insensitive name (keeping last occurrence if any)
  const dedupedMap = new Map();
  for (const item of raw) {
    if (!item || typeof item.name !== "string" || !item.name.trim()) continue;
    dedupedMap.set(item.name.trim().toLowerCase(), item);
  }
  const items = Array.from(dedupedMap.values());
  const statements = buildBatchSql(items);

  console.log(
    `Prepared ${items.length.toLocaleString("en-US")} items (${statements.length} batches of up to ${BATCH_SIZE}) for locale '${LOCALE}'.`
  );

  if (sqlOnly) {
    const outDir = path.resolve(process.cwd(), ".wrangler/tmp");
    fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, `seed-${LOCALE}.sql`);
    fs.writeFileSync(outPath, statements.join("\n\n"), "utf8");
    console.log(`Wrote SQL to ${outPath}`);
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "effloresce-catalog-seed-"));
  const targetFlag = isRemote ? "--remote" : "--local";
  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";

  try {
    // Execute in groups of 5 statements per file to stay well within D1 SQL size limits
    const STATEMENTS_PER_FILE = 5;
    const totalFiles = Math.ceil(statements.length / STATEMENTS_PER_FILE);

    for (let f = 0; f < totalFiles; f++) {
      const slice = statements.slice(
        f * STATEMENTS_PER_FILE,
        (f + 1) * STATEMENTS_PER_FILE
      );
      const sqlFile = path.join(tmpDir, `seed-part-${f + 1}.sql`);
      fs.writeFileSync(sqlFile, slice.join("\n\n"), "utf8");

      process.stdout.write(
        `\rExecuting batch ${f + 1}/${totalFiles} (${targetFlag})...`
      );
      execFileSync(
        npxCmd,
        ["wrangler", "d1", "execute", DB_NAME, targetFlag, "--file", sqlFile],
        { stdio: "pipe" }
      );
    }
    console.log(
      `\nSeeded ${items.length.toLocaleString("en-US")} '${LOCALE}' items into ${DB_NAME} (${targetFlag}).`
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main();
