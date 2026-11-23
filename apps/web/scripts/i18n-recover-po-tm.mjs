// 一次性恢复工具（ADR-0020 迁移）：从 git HEAD 的旧 explicit-id PO 把既有译文
// 按「英文原文」映射回填到新的 source-text-as-id PO（补 `extract --clean` 丢掉的存量翻译）。
//
// 原理：旧 PO 里 en-US 的 msgstr = 英文原文、其余 locale 的 msgstr = 译文，二者经同一 msgid(=旧 key) 关联。
//   建 旧key→英文(en-US msgstr) 映射，再对每个 locale 建 英文→译文，按新 PO 的 msgid(=英文) 命中回填（仅填空 msgstr）。
//
// 用法：node scripts/i18n-recover-po-tm.mjs <catalog-rel-dir> [--ref <git-ref>] [--write]
//   catalog-rel-dir：相对仓库根，如 apps/web/src/locales/lingui 或 contexts/perps/src/locales
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const catalogRel = args.find((a) => !a.startsWith("--"));
const write = args.includes("--write");
const refIdx = args.indexOf("--ref");
const ref = refIdx >= 0 ? args[refIdx + 1] : "HEAD";

if (!catalogRel) {
  console.error(
    "用法: node scripts/i18n-recover-po-tm.mjs <catalog-rel-dir> [--ref <git-ref>] [--write]",
  );
  process.exit(2);
}

const repoRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const catalogAbs = path.join(repoRoot, catalogRel);

/** git show <ref>:<relpath>，文件不存在返回 null。 */
function gitShow(relpath) {
  try {
    return execFileSync("git", ["show", `${ref}:${relpath}`], { encoding: "utf8" });
  } catch {
    return null;
  }
}

/** 极简单行 PO 解析：返回 Map<msgid, msgstr>（忽略空 id / 空 str）。 */
function parsePo(text) {
  const map = new Map();
  const lines = text.split("\n");
  let curId = null;
  for (const line of lines) {
    const mid = line.match(/^msgid "(.*)"$/);
    if (mid) {
      curId = mid[1];
      continue;
    }
    const mstr = line.match(/^msgstr "(.*)"$/);
    if (mstr && curId) {
      if (curId && mstr[1]) map.set(curId, mstr[1]);
      curId = null;
    }
  }
  return map;
}

const escapePo = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");

// 旧 en-US PO：旧key → 英文原文
const enRel = path.join(catalogRel, "en-US", "messages.po");
const oldEnText = gitShow(enRel);
if (!oldEnText) {
  console.error(`找不到旧 en-US PO：${ref}:${enRel}`);
  process.exit(2);
}
const oldKeyToEn = parsePo(oldEnText);

const localeDirs = fs
  .readdirSync(catalogAbs, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== "en-US")
  .map((d) => d.name);

let grandFilled = 0;
for (const locale of localeDirs) {
  const rel = path.join(catalogRel, locale, "messages.po");
  const oldText = gitShow(rel);
  if (!oldText) continue;
  const oldKeyToTr = parsePo(oldText);
  // 英文原文 → 该 locale 旧译文
  const enToTr = new Map();
  for (const [key, en] of oldKeyToEn) {
    const tr = oldKeyToTr.get(key);
    if (tr) enToTr.set(en, tr);
  }

  const newPath = path.join(catalogAbs, locale, "messages.po");
  if (!fs.existsSync(newPath)) continue;
  const lines = fs.readFileSync(newPath, "utf8").split("\n");
  let curId = null;
  let filled = 0;
  for (let i = 0; i < lines.length; i++) {
    const mid = lines[i].match(/^msgid "(.*)"$/);
    if (mid) {
      curId = mid[1];
      continue;
    }
    if (lines[i] === 'msgstr ""' && curId) {
      const tr = enToTr.get(curId);
      if (tr) {
        if (write) lines[i] = `msgstr "${escapePo(tr)}"`;
        filled++;
      }
      curId = null;
    }
  }
  if (write && filled) fs.writeFileSync(newPath, lines.join("\n"));
  grandFilled += filled;
  console.log(`[${locale}] 恢复 ${filled}`);
}
console.log(`\n=== ${write ? "已写入" : "DRY-RUN"}：恢复 ${grandFilled} 条 ===`);
