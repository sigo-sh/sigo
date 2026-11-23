import { readFile, writeFile } from "node:fs/promises";

import { formatter } from "@lingui/format-po";

const [, , locale, translationsPath, ...rest] = process.argv;
const overwrite = rest.includes("--overwrite");
const catalogPaths = rest.filter((argument) => argument !== "--overwrite");

if (locale === undefined || translationsPath === undefined || catalogPaths.length === 0) {
  console.error(
    "Usage: node scripts/i18n-apply-translations.mjs <locale> <translations.json> <catalog.po...> [--overwrite]\n" +
      "  catalog 写源 catalog packages/i18n-catalog/locales/<locale>/messages.po，再跑 pnpm i18n:split（ADR-0332）",
  );
  process.exit(1);
}

const rows = JSON.parse(await readFile(translationsPath, "utf8"));
if (!Array.isArray(rows)) throw new TypeError("Translation input must be a JSON array.");

function sourceKey(context, message) {
  return `${context ?? ""}\u0000${message}`;
}

const translations = new Map();
for (const row of rows) {
  if (
    typeof row !== "object" ||
    row === null ||
    typeof row.message !== "string" ||
    typeof row.translation !== "string" ||
    row.translation.length === 0
  ) {
    throw new TypeError("Each translation needs non-empty message and translation strings.");
  }
  const key = sourceKey(row.context, row.message);
  if (translations.has(key)) throw new Error(`Duplicate translation: ${row.message}`);
  translations.set(key, row.translation);
}

const po = formatter();
const matched = new Set();
let totalFilled = 0;

for (const catalogPath of catalogPaths) {
  const existing = await readFile(catalogPath, "utf8");
  const catalog = await po.parse(existing);
  let filled = 0;

  for (const [id, entry] of Object.entries(catalog)) {
    if (entry.obsolete || (!overwrite && entry.translation.length > 0)) continue;
    const key = sourceKey(entry.context, entry.message ?? id);
    const translation = translations.get(key);
    if (translation === undefined) continue;
    entry.translation = translation;
    matched.add(key);
    filled += 1;
  }

  if (filled > 0) {
    const output = po.serialize(catalog, {
      existing,
      locale,
      sourceLocale: "en-US",
    });
    await writeFile(catalogPath, output);
  }
  totalFilled += filled;
  process.stdout.write(`Filled ${filled} translations in ${catalogPath}\n`);
}

const unmatched = [...translations.keys()].filter((key) => !matched.has(key));
if (unmatched.length > 0) {
  throw new Error(`Translations did not match an empty catalog entry: ${unmatched.join(", ")}`);
}

process.stdout.write(
  `Filled ${totalFilled} catalog entries from ${matched.size} source messages.\n`,
);
