// Lingui 迁移回填工具（ADR-0012）。
//
// 用法：迁组件到 <Trans id="legacy.key">/t({id})→ `lingui extract` 生成空 msgstr →
//   node scripts/i18n-backfill.mjs <catalog-dir> [--legacy <dir>] [--write] [--force]
// 从旧 react-intl JSON（apps/web/src/locales/{locale}.json）按 msgid 回填翻译，
// 顺带把 {{name}} 占位符转成 Lingui ICU 的 {name}。
//
// 安全策略：仅自动回填「ICU 安全」的条目；含 HTML / 裸花括号 / 引号挨特殊符的条目
// 默认**只标记不填**（ICU 会解析错或渲染错），需人工处理（--force 可强填，自负风险）。
//
// catalog-dir 指源 catalog ../../packages/i18n-catalog/locales（含 {locale}/messages.po，ADR-0332）；
// 两壳 .po 是生成物，回填后跑 `pnpm i18n:split`。
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const positional = args.filter((a) => !a.startsWith("--"));
const catalogDir = positional[0];
const write = args.includes("--write");
const force = args.includes("--force");
// --by-source（ADR-0020 决策5）：source-text-as-id 下 PO 的 msgid = 英文原文，
// 而旧 JSON 按 explicit-id 键存。开此模式时按「英文值」匹配回填：
// 先从旧 en-US.json 建「英文原文 → 旧 key」映射，再用该 key 取各 locale 译文。
const bySource = args.includes("--by-source");
const legacyIdx = args.indexOf("--legacy");
const legacyDir = legacyIdx >= 0 ? args[legacyIdx + 1] : "src/locales";
const localeIdx = args.indexOf("--locale");
const selectedLocale = localeIdx >= 0 ? args[localeIdx + 1] : undefined;

if (!catalogDir) {
  console.error(
    "用法: node scripts/i18n-backfill.mjs <catalog-dir> [--legacy <dir>] [--locale <locale>] [--by-source] [--write] [--force]",
  );
  process.exit(2);
}

/** source-text-as-id 模式：从旧 en-US.json 建「英文原文 → 旧 key」映射（首个命中为准）。 */
function buildEnValueToKey() {
  const enPath = path.join(legacyDir, "en-US.json");
  if (!fs.existsSync(enPath)) {
    console.error(`[--by-source] 缺旧 en-US.json：${enPath}`);
    process.exit(2);
  }
  const enJson = JSON.parse(fs.readFileSync(enPath, "utf8"));
  const map = new Map();
  for (const [key, value] of Object.entries(enJson)) {
    if (typeof value === "string" && value !== "" && !map.has(value)) map.set(value, key);
  }
  return map;
}

/** {{ name }} → {name}（trim 内部空白）。 */
const convertPlaceholders = (s) => s.replace(/\{\{\s*([\w.]+)\s*\}\}/g, "{$1}");

/** 转换后做 ICU 安全分类，返回 reasons[]（空 = 安全）。 */
function classify(converted) {
  const reasons = [];
  if (/<[a-z/!][^>]*>/i.test(converted)) reasons.push("html");
  // 去掉合法占位符 {name} 后若仍有裸 { 或 }，ICU 解析会炸
  const stripped = converted.replace(/\{[\w.]+\}/g, "");
  if (/[{}]/.test(stripped)) reasons.push("bare-brace");
  // ICU 中 ' 仅在挨着 { } # | ' 时才转义（会吞字符）；其余 ' 安全
  if (/'[{}#|']/.test(converted)) reasons.push("quote-escape");
  return reasons;
}

/** PO 字符串值转义（仅处理单行常见情况：\ " 与换行）。 */
const escapePo = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");

const poFiles = fs
  .readdirSync(catalogDir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => ({ locale: d.name, po: path.join(catalogDir, d.name, "messages.po") }))
  .filter(
    (x) => fs.existsSync(x.po) && (selectedLocale === undefined || x.locale === selectedLocale),
  );

let grandFilled = 0;
let grandFlagged = 0;
const flaggedSamples = [];

// --by-source：英文原文 → 旧 key 映射（一次构建，各 locale 复用）。
const enValueToKey = bySource ? buildEnValueToKey() : null;

for (const { locale, po } of poFiles) {
  // source-text-as-id 下 en-US 是 source locale（msgstr 留空即用 msgid），无需回填。
  if (bySource && locale === "en-US") continue;
  const legacyPath = path.join(legacyDir, `${locale}.json`);
  if (!fs.existsSync(legacyPath)) {
    console.log(`[${locale}] 跳过（无旧 JSON ${legacyPath}）`);
    continue;
  }
  const rawLegacy = JSON.parse(fs.readFileSync(legacyPath, "utf8"));
  // bySource 时把 legacy 重键为「英文原文 → 该 locale 译文」，使下方按 msgid(=英文) 命中。
  const legacy = bySource
    ? Object.fromEntries(
        [...enValueToKey].flatMap(([enText, key]) => {
          const v = rawLegacy[key];
          return typeof v === "string" ? [[enText, v]] : [];
        }),
      )
    : rawLegacy;
  const lines = fs.readFileSync(po, "utf8").split("\n");

  let curId = null;
  let filled = 0;
  let flagged = 0;
  let missing = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^msgid "(.+)"$/);
    if (m) {
      curId = m[1];
      continue;
    }
    if (lines[i] === 'msgstr ""' && curId) {
      const raw = legacy[curId];
      if (typeof raw !== "string" || raw === "") {
        missing++;
      } else {
        const converted = convertPlaceholders(raw);
        const reasons = classify(converted);
        if (reasons.length && !force) {
          flagged++;
          if (flaggedSamples.length < 12)
            flaggedSamples.push(
              `  [${locale}] ${curId} (${reasons.join(",")}): ${JSON.stringify(raw).slice(0, 70)}`,
            );
        } else {
          if (write) lines[i] = `msgstr "${escapePo(converted)}"`;
          filled++;
        }
      }
      curId = null;
    }
  }
  if (write && filled) fs.writeFileSync(po, lines.join("\n"));
  grandFilled += filled;
  grandFlagged += flagged;
  console.log(`[${locale}] 可填 ${filled} | 标记需人工 ${flagged} | 旧 JSON 无此 key ${missing}`);
}

console.log(
  `\n=== ${write ? "已写入" : "DRY-RUN"}：可填 ${grandFilled} | 标记 ${grandFlagged} ===`,
);
if (flaggedSamples.length) {
  console.log("标记样例（HTML / 裸花括号 / 引号转义，需人工或 component placeholder）：");
  console.log(flaggedSamples.join("\n"));
}
if (!write) console.log("\n（加 --write 落盘；加 --force 连标记项一并强填）");
