#!/usr/bin/env node
// i18n-english-source.mjs
// 「英文源」护栏：源 locale(en-US) catalog 的 msgid 必须是英文——msgid 含 CJK = 非英文源串。
//
// 根因背景：本仓约定 `sourceLocale: en-US`（lingui.config），源文本即 msgid、中文落 zh-CN
// catalog（见 coding-standards react.md「i18n」+ ADR-0012）。但没有任何闸门强制这条：
//   - `react/jsx-no-literals`：`ignoreProps:true` 放过 `label="中文"`（prop 裸串）、
//     `elementOverrides` 豁免 `<Trans>中文</Trans>`（宏内源串）→ A/B 两类中文源全漏。
//   - `i18n:check`：只查 catalog 与源同步，不看语言。
//   - `i18n-catalog-coverage`：只查「用了 macro 的 context 有无 catalog」，不看语言。
// → 中文源串（`<Trans>中文</Trans>` / `t`中文`` / `label="中文"`）能一路绿灯进生产，
//   让 en-US 用户看到中文（dogfood 2026-07-03 在 perps 下单区实锤）。
//
// 为何在 catalog 层拦、而非 eslint 规则：抽取后 A/B 两类源串都归一成 en-US.po 的 msgid，
// 一处扫全抓；eslint 受 ignoreProps/elementOverrides 限制天然漏这两类。en-US.po 的 msgid
// 就是「源」的单一事实源。
//
// baseline 冻结存量（广域 i18n 债，逐步清）、双向闸：新增中文源 or 修复存量都 exit 1，
// 强制同 commit 更新 baseline（双向闸）。
//
// 用法：
//   node scripts/i18n-english-source.mjs check     // 与 baseline 比对（默认，CI gates 挂这个）
//   node scripts/i18n-english-source.mjs update     // 覆盖 baseline（人工确认存量变化后）
//   node scripts/i18n-english-source.mjs snapshot    // 等同 update，首次快照语义
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { SHELL_DIRS } from "@sigla/i18n-catalog/scripts/i18n-split.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_PATH = join(REPO_ROOT, "i18n-english-source-baseline.json");
const MODE = process.argv[2] ?? "check";
const SOURCE_LOCALE = "en-US";
// CJK：符号/标点(U+3000–303F) + 扩展A/统一表意(U+3400–9FFF) + 全角形式(U+FF00–FFEF)。
// 用 unicode 转义而非字面 CJK 字符（否则表意空格 U+3000 触发 no-irregular-whitespace）。
const CJK = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/;

if (!["check", "update", "snapshot"].includes(MODE)) {
  console.error(`Unknown mode: ${MODE}. Use check | update | snapshot.`);
  process.exit(2);
}

const GENERATED_SHELL_CATALOGS = Object.values(SHELL_DIRS).map((dir) => `${dir}/`);

/** 所有受追踪的 en-US 源 catalog（git 已跟踪）。 */
function sourceCatalogs() {
  const out = execFileSync("git", ["ls-files"], { cwd: REPO_ROOT, encoding: "utf8" });
  return (
    out
      .split("\n")
      .filter((p) => new RegExp(`/${SOURCE_LOCALE}/messages\\.po$`).test(p))
      // 两壳 .po 是源 catalog 的生成物（ADR-0332），只审源，免得同一条 msgid 记三遍。
      .filter((p) => !GENERATED_SHELL_CATALOGS.some((dir) => p.startsWith(dir)))
      // `git ls-files` 读的是**索引**：catalog 已删但删除还没 stage 时，这里仍会列出它。
      // 不过滤就 ENOENT 崩（删 catalog 的人必踩）。漏掉的条目会让 baseline 比对报「存量修复」，
      // 提示同 commit 更新 baseline——正是期望行为，不会掩盖问题。
      .filter((p) => existsSync(join(REPO_ROOT, p)))
      .sort()
  );
}

/** .po 一行 `"..."` → 原字符串（去引号 + 反转义）。 */
function unquote(line) {
  const inner = line.slice(line.indexOf('"') + 1, line.lastIndexOf('"'));
  return inner.replace(/\\"/g, '"').replace(/\\n/g, "\n").replace(/\\\\/g, "\\");
}

/** 从 .po 抽出「含 CJK 的 msgid」原文列表（msgid 多行续行会重建）。 */
function cjkMsgids(poPath) {
  const lines = readFileSync(join(REPO_ROOT, poPath), "utf8").split("\n");
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("msgid ")) continue;
    const parts = [unquote(lines[i].slice("msgid ".length))];
    let j = i + 1;
    while (j < lines.length && lines[j].startsWith('"')) {
      parts.push(unquote(lines[j]));
      j++;
    }
    const msgid = parts.join("");
    if (msgid !== "" && CJK.test(msgid)) found.push(msgid);
    i = j - 1;
  }
  return found.sort();
}

// 当前实况：{ catalog: [含 CJK 的 msgid...] }（仅收录有命中的 catalog）。
const current = {};
for (const po of sourceCatalogs()) {
  const hits = cjkMsgids(po);
  if (hits.length > 0) current[po] = hits;
}
const currentTotal = Object.values(current).reduce((n, a) => n + a.length, 0);

// ── update / snapshot：写 baseline ──
if (MODE === "snapshot" || MODE === "update") {
  const payload = {
    version: 1,
    note: "en-US 源 catalog 里的中文 msgid（非英文源串）存量冻结；只减不增。清一条改一处源码 + 重跑 update。",
    total: currentTotal,
    offenders: current,
  };
  writeFileSync(BASELINE_PATH, JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(
    `✓ [i18n-english-source] baseline 已更新：冻结 ${currentTotal} 条中文源 msgid（${Object.keys(current).length} 个 catalog）。`,
  );
  process.exit(0);
}

// ── check ──
if (!existsSync(BASELINE_PATH)) {
  console.error(
    `✗ [i18n-english-source] baseline 不存在：${BASELINE_PATH}\n  先跑 \`node scripts/i18n-english-source.mjs snapshot\` 生成首次快照。`,
  );
  process.exit(1);
}
const baseline = JSON.parse(readFileSync(BASELINE_PATH, "utf8")).offenders ?? {};

const allCatalogs = new Set([...Object.keys(baseline), ...Object.keys(current)]);
const added = []; // 新增中文源（回归）
const removed = []; // 存量已修（须收缩 baseline）
for (const po of [...allCatalogs].sort()) {
  const base = new Set(baseline[po] ?? []);
  const cur = new Set(current[po] ?? []);
  for (const m of cur) if (!base.has(m)) added.push({ po, msgid: m });
  for (const m of base) if (!cur.has(m)) removed.push({ po, msgid: m });
}

if (added.length === 0 && removed.length === 0) {
  console.log(
    `✓ [i18n-english-source] 无新增中文源串；存量 ${currentTotal} 条与 baseline 一致（英文源约定守住）。`,
  );
  process.exit(0);
}

if (added.length > 0) {
  console.error(`✗ [i18n-english-source] 新增 ${added.length} 条中文源串（违反「英文源」约定）：`);
  for (const { po, msgid } of added.slice(0, 30)) {
    const short = msgid.length > 60 ? msgid.slice(0, 57) + "…" : msgid;
    console.error(`    - [${po.replace(/\/locales.*/, "")}] "${short}"`);
  }
  if (added.length > 30) console.error(`    …还有 ${added.length - 30} 条`);
  console.error(
    "\n  修复：把源文本改成英文（`<Trans>English</Trans>` / `t`English`` / `label={t`English`}`），",
  );
  console.error("  中文落对应 zh-CN catalog 的 msgstr；改完 `pnpm i18n:extract`。");
}
if (removed.length > 0) {
  console.error(
    `\n✗ [i18n-english-source] 有 ${removed.length} 条存量中文源已修复但 baseline 未收缩（双向闸）：`,
  );
  for (const { po, msgid } of removed.slice(0, 10)) {
    const short = msgid.length > 60 ? msgid.slice(0, 57) + "…" : msgid;
    console.error(`    - [${po.replace(/\/locales.*/, "")}] "${short}"`);
  }
  console.error(
    "\n  修好存量是好事，但须同 commit 收缩 baseline：`node scripts/i18n-english-source.mjs update`。",
  );
}
process.exit(1);
