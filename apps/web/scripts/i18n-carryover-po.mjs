// Lingui PO→PO 译文搬迁工具（ADR-0049 纯 headless 内核迁移用）。
//
// 场景：某 context 的 web JSX（含 `<Trans>`/`t` 宏）从 contexts/<ctx>/src 搬到 apps/web/src 后，
//   宏改由源 catalog（packages/i18n-catalog/locales，ADR-0332）extract，旧 context catalog 即将删除。
//   本工具在删除前，把旧 context catalog 里**已有的非空译文**按 msgid（source-text-as-id）
//   搬进 app 壳 catalog 的**空 msgstr**，保证「译过的仍译过」= 行为保真（不制造 i18n 回归）。
//
// 用法（先跑 `pnpm i18n:extract` 让源 catalog 生成对应 msgid 空条目；搬完再跑 `pnpm i18n:split`）：
//   node scripts/i18n-carryover-po.mjs <src-locales-dir> <dst-locales-dir> [--write]
//   src/dst 形如 ../../contexts/portfolio/src/locales 与 ../../packages/i18n-catalog/locales（各含 {locale}/messages.po）。
//
// 安全策略：只填 dst 里**当前为空**的 msgstr（绝不覆盖 app 已有译文）；按 msgctxt+msgid 精确匹配；
//   不加不删条目（obsolete 跳过）。默认 dry-run，--write 才落盘。
import fs from "node:fs";
import path from "node:path";

import PO from "pofile";

const positional = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const [srcDir, dstDir] = positional;
const write = process.argv.includes("--write");

if (!srcDir || !dstDir) {
  console.error(
    "用法: node scripts/i18n-carryover-po.mjs <src-locales-dir> <dst-locales-dir> [--write]",
  );
  process.exit(2);
}

/** 条目唯一键 = msgctxt \x04 msgid（source-text-as-id 下 msgid 即源文本）。 */
const keyOf = (it) => (it.msgctxt ? `${it.msgctxt}` : "") + it.msgid;
const isFilled = (it) => (it.msgstr || []).some((s) => s !== "");

const locales = fs
  .readdirSync(srcDir)
  .filter((l) => fs.existsSync(path.join(srcDir, l, "messages.po")));

let grandFilled = 0;
for (const loc of locales) {
  const dstPath = path.join(dstDir, loc, "messages.po");
  if (!fs.existsSync(dstPath)) {
    console.log(`  ${loc}: dst 无此 locale，跳过`);
    continue;
  }
  const src = PO.parse(fs.readFileSync(path.join(srcDir, loc, "messages.po"), "utf8"));
  const dst = PO.parse(fs.readFileSync(dstPath, "utf8"));

  const srcMap = new Map();
  for (const it of src.items) {
    if (it.obsolete || !isFilled(it)) continue;
    srcMap.set(keyOf(it), it.msgstr);
  }

  let filled = 0;
  for (const it of dst.items) {
    if (it.obsolete || isFilled(it)) continue; // 不覆盖 app 已有译文
    const carried = srcMap.get(keyOf(it));
    if (carried) {
      it.msgstr = carried.slice();
      filled++;
    }
  }
  grandFilled += filled;
  console.log(`  ${loc}: 搬入 ${filled} 条（src 非空 ${srcMap.size}）`);
  if (write && filled > 0) fs.writeFileSync(dstPath, dst.toString());
}
console.log(`合计搬入 ${grandFilled} 条译文，write=${write}`);
