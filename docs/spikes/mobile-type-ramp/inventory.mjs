#!/usr/bin/env node
// mobile 字号盘点（SIGLA-1583 / ADR-0186）：扫 apps/mobile 的 src + app，统计
//   1. 任意值字号类 `text-[Npx]`
//   2. rem 字号类 `text-xs` … `text-9xl`（inlineRem = 14 ⇒ 实际 px = rem × 14）
//   3. RN style 里的数字 `fontSize: N`（不归 className 闸，但同属字号债，一并盘点）
// 每处按所在字符串字面量（取不到则整行）里的信号判角色，输出 Markdown：
//   字号 × 角色 × 次数 · 生产 / 测试拆开 · 每个字号的文件分布。
//
// 用法（仓库根）：node docs/spikes/mobile-type-ramp/inventory.mjs [--sites] > out.md
//   --sites：追加逐处清单（file:line · 原值 · 角色 · 建议档），供迁移票机械执行。
//
// 角色判据（按优先级取第一条命中；是启发式，迁移时逐屏截图对稿兜底）：
//   display  px ≥ 24                                     —— 首屏大数 / 金额输入
//   value    含 font-mono* 或 tabular-nums                —— 可扫读数值
//   title    px ≥ 15 且字重 ≥ semibold                    —— 区块 / sheet / 页面标题
//   caption  px ≤ 11.5，或 uppercase / tracking-wide*     —— 脚注、表头、徽标、轴刻度
//   label    次要色（muted-foreground / text-2 / text-3） —— 字段标签、KV 行标签、元信息
//   body     其余                                         —— 正文、行主文本、按钮、输入
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const MOBILE = join(REPO, "apps/mobile");
const ROOTS = ["src", "app"].map((d) => join(MOBILE, d));
const INLINE_REM = 14; // ADR-0121 决策 4
const SHOW_SITES = process.argv.includes("--sites");

// Tailwind v3 默认 rem 档（size, lineHeight），NativeWind 照搬
const REM_SCALE = {
  xs: [0.75, 1],
  sm: [0.875, 1.25],
  base: [1, 1.5],
  lg: [1.125, 1.75],
  xl: [1.25, 1.75],
  "2xl": [1.5, 2],
  "3xl": [1.875, 2.25],
  "4xl": [2.25, 2.5],
  "5xl": [3, 1],
  "6xl": [3.75, 1],
  "7xl": [4.5, 1],
  "8xl": [6, 1],
  "9xl": [8, 1],
};

// ADR-0186「档位」定稿 —— 与 ADR 正文逐字一致
const RAMP = {
  caption: { size: 11, lineHeight: 14 },
  label: { size: 12, lineHeight: 16 },
  body: { size: 14, lineHeight: 18 },
  title: { size: 16, lineHeight: 21 },
  "title-lg": { size: 18, lineHeight: 23 },
  headline: { size: 20, lineHeight: 26 },
  "display-sm": { size: 24, lineHeight: 30 },
  display: { size: 30, lineHeight: 36 },
  "display-lg": { size: 36, lineHeight: 44 },
};

/** 旧 px → 新档：只看字号（ADR-0186「映射」；阈值 = 设计稿 handoff/type-scale.md 的取整规则）。 */
function tierFor(px) {
  if (px <= 11) return "caption";
  if (px <= 12.5) return "label";
  if (px <= 14.5) return "body";
  if (px <= 17) return "title";
  if (px <= 19) return "title-lg";
  if (px <= 22) return "headline";
  if (px <= 27) return "display-sm";
  if (px <= 33) return "display";
  return "display-lg";
}

/**
 * 不进阶梯的具名例外（ADR-0186「例外」）：分享卡是导出成位图的 artwork，主视觉大字与水印属于
 * 图形构图而非界面文字（同设计稿 Type Scale 对图表 SVG 刻度的处理）。只认 style 里的数字字号。
 */
const isArtwork = (s) => s.kind === "style" && /ShareCard\.tsx$/.test(s.rel) && s.px > 36;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(p);
  }
  return out;
}

const isTestFile = (rel) => /\.test\.tsx?$/.test(rel) || rel.includes("/__tests__/");

/** 取覆盖 [start,end) 的最小字符串字面量（" ' `），取不到就整行。 */
function enclosingLiteral(line, start, end) {
  for (const q of ['"', "'", "`"]) {
    const l = line.lastIndexOf(q, start);
    const r = line.indexOf(q, end);
    if (l !== -1 && r !== -1) return line.slice(l + 1, r);
  }
  return line;
}

function roleOf(px, ctx) {
  if (px >= 24) return "display";
  if (/\bfont-mono\b|font-mono-|tabular-nums/.test(ctx)) return "value";
  if (px >= 15 && /font-(semibold|bold|extrabold)\b/.test(ctx)) return "title";
  if (px <= 11.5 || /\buppercase\b|tracking-(wide|wider|widest)\b/.test(ctx)) return "caption";
  if (/text-(muted-foreground|text-2|text-3)\b/.test(ctx)) return "label";
  return "body";
}

const ROLES = ["caption", "label", "body", "value", "title", "display"];
const ARB = /(?<![\w-])text-\[(\d+(?:\.\d+)?)px\]/g;
const REM = /(?<![\w\-/[])text-(xs|sm|base|lg|xl|[2-9]xl)(?![\w-])/g;
const STYLE = /\bfontSize:\s*(\d+(?:\.\d+)?)\b/g;
const COMMENT = /^\s*(\/\/|\*|\/\*)/;

const sites = [];
for (const file of ROOTS.flatMap((r) => walk(r))) {
  const rel = relative(REPO, file);
  const test = isTestFile(rel);
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (COMMENT.test(line)) return;
      const push = (kind, raw, px, m) => {
        const ctx = enclosingLiteral(line, m.index, m.index + m[0].length);
        const site = { rel, line: i + 1, test, kind, raw, px, role: roleOf(px, ctx) };
        sites.push({ ...site, tier: isArtwork(site) ? "artwork" : tierFor(px) });
      };
      for (const m of line.matchAll(ARB)) push("arbitrary", m[0], Number(m[1]), m);
      for (const m of line.matchAll(REM)) push("rem", m[0], REM_SCALE[m[1]][0] * INLINE_REM, m);
      for (const m of line.matchAll(STYLE)) push("style", m[0], Number(m[1]), m);
    });
}

// ---------- 输出 ----------
const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, ""));
const signed = (n) => `${n > 0 ? "+" : ""}${fmt(n)}`;
const groupBy = (xs, key) =>
  xs.reduce((m, x) => m.set(key(x), [...(m.get(key(x)) ?? []), x]), new Map());
const shift = (s) => (s.tier === "artwork" ? 0 : RAMP[s.tier].size - s.px);
const tierCell = (tier) =>
  tier === "artwork" ? "保留（artwork）" : `\`${tier}\` ${RAMP[tier].size}`;
const roleCells = (xs) => {
  const byRole = groupBy(xs, (s) => s.role);
  return ROLES.map((r) => byRole.get(r)?.length ?? "").join(" | ");
};

const prod = sites.filter((s) => !s.test);
const log = (s = "") => process.stdout.write(`${s}\n`);

log("# mobile 字号盘点（自动生成，勿手改）");
log();
log(`生成：\`node docs/spikes/mobile-type-ramp/inventory.mjs\` · inlineRem = ${INLINE_REM}`);
log();
log("## 总量");
log();
log("| 来源 | 生产 | 测试 | 去重字号数（生产） |");
log("|---|---:|---:|---:|");
for (const kind of ["arbitrary", "rem", "style"]) {
  const all = sites.filter((s) => s.kind === kind);
  const p = all.filter((s) => !s.test);
  log(
    `| ${kind} | ${p.length} | ${all.length - p.length} | ${new Set(p.map((s) => s.raw)).size} |`,
  );
}
log();

log("## 旧值 → 新档（生产代码，字号 × 角色 × 次数）");
log();
log("rem 类的「实际 px」= rem × 14；style 指 RN style 里的数字 `fontSize`。");
log();
log(`| 原值 | 实际 px | ${ROLES.join(" | ")} | 合计 | 新档 | 位移 |`);
log(`|---|---:|${ROLES.map(() => "---:").join("|")}|---:|---|---:|`);
const rows = [...groupBy(prod, (s) => `${s.raw}|${s.tier}`).values()].sort(
  (a, b) => a[0].px - b[0].px || a[0].raw.localeCompare(b[0].raw),
);
for (const xs of rows) {
  const [{ raw, px, tier }] = xs;
  log(
    `| \`${raw}\` | ${fmt(px)} | ${roleCells(xs)} | ${xs.length} | ${tierCell(tier)} | ${signed(shift(xs[0]))} |`,
  );
}
log();

log("## 按实际 px 聚合（生产代码，三种来源合并）");
log();
log(`| 实际 px | ${ROLES.join(" | ")} | 合计 |`);
log(`|---:|${ROLES.map(() => "---:").join("|")}|---:|`);
for (const [px, xs] of [...groupBy(prod, (s) => s.px).entries()].sort((a, b) => a[0] - b[0]))
  log(`| ${fmt(px)} | ${roleCells(xs)} | ${xs.length} |`);
log();

log("## 新档落点（生产代码）");
log();
log("| 新档 | size / lineHeight | 吸附进来的旧 px（次数） | 合计 |");
log("|---|---|---|---:|");
for (const [tier, spec] of Object.entries(RAMP)) {
  const xs = prod.filter((s) => s.tier === tier);
  const parts = [...groupBy(xs, (s) => s.px).entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([px, ys]) => `${fmt(px)}（${ys.length}）`);
  log(`| \`${tier}\` | ${spec.size} / ${spec.lineHeight} | ${parts.join(" · ")} | ${xs.length} |`);
}
log();

log("## 位移 > 1px（生产代码，按角色）");
log();
const big = prod.filter((s) => Math.abs(shift(s)) > 1);
for (const [role, xs] of [...groupBy(big, (s) => s.role).entries()]) {
  log(`### ${role}（${xs.length} 处）`);
  log();
  log("| 原值 | 新档 | 位移 | 位置 |");
  log("|---|---|---:|---|");
  for (const s of xs)
    log(`| \`${s.raw}\` | ${tierCell(s.tier)} | ${signed(shift(s))} | \`${s.rel}:${s.line}\` |`);
  log();
}

log("## 每个原值的文件分布（生产代码）");
log();
for (const [raw, xs] of [...groupBy(prod, (s) => s.raw).entries()].sort(
  (a, b) => a[1][0].px - b[1][0].px,
)) {
  const files = [...groupBy(xs, (s) => s.rel).entries()].sort((a, b) => b[1].length - a[1].length);
  log(
    `- \`${raw}\`（${xs.length} 处 / ${files.length} 文件）：${files.map(([f, ys]) => `\`${f.replace("apps/mobile/", "")}\`×${ys.length}`).join("，")}`,
  );
}

if (SHOW_SITES) {
  log();
  log("## 逐处清单（含测试）");
  log();
  log("| 位置 | 原值 | 实际 px | 角色 | 新档 | 测试 |");
  log("|---|---|---:|---|---|---|");
  for (const s of sites)
    log(
      `| \`${s.rel}:${s.line}\` | \`${s.raw}\` | ${fmt(s.px)} | ${s.role} | ${tierCell(s.tier)} | ${s.test ? "✓" : ""} |`,
    );
}
