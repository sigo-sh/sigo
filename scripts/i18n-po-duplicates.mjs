#!/usr/bin/env node
// .po 词条闸，两段：
//
// 1. 重复词条：同一 catalog 里同一 msgctxt + msgid 出现两次即红。
//    来源通常是手工 / union 合并 .po 冲突。Lingui 读到重复词条时静默取其一，译文可能悄悄丢失。
//    修法：删掉多余的一份（留有译文的那份），再跑 `pnpm i18n:extract`。
//
// 2. 短 msgid 缺 context（ADR-0332 §3）：源 catalog 只有一份，同一英文在两壳不同语义下会撞成一条译文
//    （`Close` 关闭 / 平仓、`Open` 未成交 / 开仓……）。判据：无 msgctxt、≤ 2 个词、引用同时落在两壳、
//    且两壳调用点所在功能目录（web `pages/<面>`、mobile `screens/<面>`，其余取 `src/` 下第一层）无交集。
//    存量冻结在 `scripts/i18n-po-duplicates-baseline.json`：新增即红；存量修好了也红，提示同提交删 baseline 行。
//    修法：给调用点加语义 context（`msg({ message, context })` / `<Trans context=…>`），再跑 `pnpm i18n:extract`。
//    确认两处同义时，把 msgid 记进 baseline（`--update-baseline`）并在评审里写明理由。
//
// 秒级。用法：node scripts/i18n-po-duplicates.mjs [--update-baseline]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { formatter } from "@lingui/format-po";

import { entryKey } from "./po-merge-driver.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_CATALOG = "packages/i18n-catalog/locales/en-US/messages.po";
const BASELINE = "scripts/i18n-po-duplicates-baseline.json";

export function findDuplicateKeys(text) {
  const seen = new Set();
  const duplicates = new Set();
  for (const block of text.replace(/\r\n/g, "\n").split(/\n[ \t]*\n/)) {
    if (block.trim() === "") continue;
    const key = entryKey(block.replace(/^\n+/, ""));
    if (key === "\u0000header" || key.startsWith("\u0000raw")) continue;
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return [...duplicates];
}

/** 一个 `#:` 引用（相对仓库根）所在的壳与功能目录；不在两壳内返回 null。 */
export function featureOf(file) {
  const match = file.match(/^apps\/(web|mobile)\/(src|app)\/(.*)$/);
  if (match === null) return null;
  const [, shell, root, rest] = match;
  if (root === "app") return { shell, feature: "app" };
  const [first, second] = rest.split("/");
  const feature = (first === "pages" || first === "screens") && second ? second : first;
  return { shell, feature };
}

/**
 * 纯函数：源 catalog 文本 → 违反「短 msgid 必须带 context」的 msgid 列表（排序去重）。
 * @param {string} sourceText
 */
export function findAmbiguousShortMsgids(sourceText) {
  const out = new Set();
  for (const [id, entry] of Object.entries(formatter().parse(sourceText))) {
    if (entry.obsolete || entry.context) continue;
    const message = entry.message ?? id;
    if (message.trim().split(/\s+/).length > 2) continue;
    const features = { web: new Set(), mobile: new Set() };
    for (const [file] of entry.origin ?? []) {
      const at = featureOf(file);
      if (at) features[at.shell].add(at.feature);
    }
    if (features.web.size === 0 || features.mobile.size === 0) continue;
    if ([...features.web].some((feature) => features.mobile.has(feature))) continue;
    out.add(message);
  }
  return [...out].sort();
}

function checkDuplicates() {
  const files = execFileSync("git", ["ls-files", "*.po"], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
  let failed = false;
  for (const file of files) {
    const duplicates = findDuplicateKeys(fs.readFileSync(path.join(ROOT, file), "utf8"));
    if (duplicates.length === 0) continue;
    failed = true;
    const shown = duplicates.slice(0, 3).map((key) => JSON.stringify(key.replace("\u0004", " | ")));
    process.stderr.write(`✗ ${file}：${duplicates.length} 条重复词条，如 ${shown.join("、")}\n`);
  }
  if (failed) {
    process.stderr.write("修法：每条留一份（有译文的那份），再跑 pnpm i18n:extract\n");
    return false;
  }
  process.stdout.write(`✓ .po 无重复词条（${files.length} 个 catalog）\n`);
  return true;
}

function checkShortMsgidContext(update) {
  const current = findAmbiguousShortMsgids(
    fs.readFileSync(path.join(ROOT, SOURCE_CATALOG), "utf8"),
  );
  const baselinePath = path.join(ROOT, BASELINE);
  if (update) {
    const baseline = {
      note: "ADR-0332 §3 存量：两壳不同功能目录共用、无 msgctxt 的短 msgid。只减不增；加 context 后删对应行。",
      msgids: current,
    };
    fs.writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
    process.stdout.write(`✓ baseline 已更新：${current.length} 条\n`);
    return true;
  }
  const frozen = new Set(JSON.parse(fs.readFileSync(baselinePath, "utf8")).msgids);
  const added = current.filter((msgid) => !frozen.has(msgid));
  const fixed = [...frozen].filter((msgid) => !current.includes(msgid));
  if (added.length > 0) {
    process.stderr.write(
      `✗ ${added.length} 条短 msgid 被两壳不同功能面共用却没带 context（ADR-0332 §3）：\n`,
    );
    for (const msgid of added) process.stderr.write(`    ${JSON.stringify(msgid)}\n`);
    process.stderr.write(
      "修法：给调用点加语义 context（msg({ message, context }) / <Trans context=…>），再跑 pnpm i18n:extract。\n",
    );
  }
  if (fixed.length > 0) {
    process.stderr.write(`✗ ${fixed.length} 条存量已修好，请从 ${BASELINE} 删除：\n`);
    for (const msgid of fixed) process.stderr.write(`    ${JSON.stringify(msgid)}\n`);
  }
  if (added.length > 0 || fixed.length > 0) return false;
  process.stdout.write(`✓ 短 msgid context 无新增（存量 ${frozen.size} 条冻结）\n`);
  return true;
}

function main() {
  const update = process.argv.includes("--update-baseline");
  const ok = [checkDuplicates(), checkShortMsgidContext(update)].every(Boolean);
  if (!ok) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
