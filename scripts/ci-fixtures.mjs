#!/usr/bin/env node
// ci-fixtures.mjs — CI `fixtures` job 的「闸咬得动」清单（ADR-0308 §5，SIGLA-2504）。
//
// 两类东西只在这里跑（gates job 只跑现状审计，不跑它们）：
//   1. 根 package.json 里**所有**名字以 `fixtures` / `:self-test` 结尾的脚本——按名字**自动发现**，
//      新加一个 fixture 脚本不必再改 CI，也就不会再出现「注释写着进 CI、实际没人跑」（f2bf05459 之后的局面）。
//      不进 CI 的必须登记进 EXCLUDED 并写理由；登记了却已不存在的脚本 → 红（豁免清单不许过期）。
//   2. EXTRA：没有 fixture 后缀、但只该在 CI 跑的内容闸（原 i18n.yml 里那几项等）。
//
// 全部跑完再汇总（同 arch-audit.mjs），一次报出所有红闸。串行：部分 fixture 会往真实目录树写临时样本
// （tracker-guard-fixtures 写 .github/workflows/、lingui fixtures 写 apps/web/src/），并行会互相看到对方的样本。
//
// 不分组、每轮全跑。ESLint 规则的红绿环走 scripts/lib/eslint-fixture-linter.mjs：进程内、关类型信息、
// 样本不落盘——被验的规则都是纯语法规则，用不着 TypeScript Program。此前每个样本起一次带类型信息的
// `npx eslint`，五个环合计 ~21 分钟，只能拆成按路径触发的 heavy 组（SIGLA-2504）。
//
// 用法：node scripts/ci-fixtures.mjs               全部跑
//       node scripts/ci-fixtures.mjs --list        只打印清单（脚本名 → 命令），不跑
//       node scripts/ci-fixtures.mjs --extra-only  只跑 EXTRA 内容闸（本地 `pnpm check` 在没碰闸脚本时用；CI 恒全跑）
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "..");

/** 名字形如这样的根脚本视为「闸的红绿环」，自动进 CI。 */
const FIXTURE_SCRIPT = /(?:fixtures|:self-test)$/;

/**
 * 不进 CI 的 fixture / self-test 脚本：键 = 脚本名，值 = `{ reason, ticket, until }`。
 * 欠账必须有负责票与到期日（ADR-0333 §6）：`ticket` 缺失或 `until`（YYYY-MM-DD，UTC）早于今天即红，
 * 逼着有人回收，不许挂上就没人管。
 */
const EXCLUDED = new Map([]);

/** 非 fixture 后缀、但归 CI 的内容闸：[标签, 命令, 参数]。 */
const EXTRA = [
  // 原 i18n.yml：落地页语言包闸。
  ["i18n:landing-pack", "pnpm", ["run", "i18n:landing-pack"]],
  // 原 i18n.yml：源 catalog extract + 按壳 split 后，源与两壳生成物都必须无 diff（ADR-0332 §2）：
  // 有文案没进目录、或手改了生成物都红。走 turbo 远程缓存（turbo.json 的
  // @sigla/i18n-catalog#i18n:check 声明了扫描范围）：键没变就回放。
  [
    "i18n-catalog i18n:check",
    "pnpm",
    ["turbo", "run", "i18n:check", "--filter=@sigla/i18n-catalog"],
  ],
  // 原生确认面文案目录与 i18n 源一致（gen-native-strings.mjs 头注「CI 闸」）。
  ["mobile native-strings:check", "pnpm", ["--filter", "mobile", "run", "native-strings:check"]],
  // i18n:target-quality 的过渡棘轮（SIG-164）：全量闸欠账未清前，红项按 (locale, 类别) 计数只许降不许升；
  // 清完后全量闸挪进来、本条与 baseline 一并删除。
  ["i18n:target-quality:ratchet", "pnpm", ["run", "i18n:target-quality:ratchet"]],
  // 落地页预渲染闸自身的红绿环（正向随 web postbuild 跑；脚本头注 --self-test）。
  [
    "web assert-landing-prerender --self-test",
    "node",
    ["apps/web/scripts/assert-landing-prerender.mjs", "--self-test"],
  ],
];

/**
 * 归 CI、但当前内容欠账未清、接进来会让 ci-ok 恒红（= 阻断一切部署）的闸：只在 --list 里列出，不跑。
 * 清完欠账即挪进 EXTRA。键 = 闸，值 = 理由。
 */
const PENDING = new Map([
  [
    "i18n:target-quality",
    {
      reason:
        "原 i18n.yml 的译文质量闸；f2bf05459 删 workflow 后欠账累积（2026-11-16 本地实测 94228 项：16 个 locale 各缺数千条译文 + en-US 首尾空白），待补译后接回（SIGLA-2504 交接）；过渡期由 EXTRA 的 i18n:target-quality:ratchet 挡增长",
      ticket: "SIG-164",
      until: "2026-12-18",
    },
  ],
]);

/** 校验 EXCLUDED / PENDING 的条目结构与期限；返回红项列表。today = YYYY-MM-DD（UTC）。 */
export function checkDebtEntries(label, entries, today) {
  const problems = [];
  for (const [name, entry] of entries) {
    const where = `${label}「${name}」`;
    if (!entry || typeof entry.reason !== "string" || entry.reason.trim() === "")
      problems.push(`${where}缺 reason`);
    if (!entry || !/^SIG-\d+$/.test(entry.ticket ?? ""))
      problems.push(`${where}缺负责票 ticket（形如 SIG-<n>）`);
    const until = entry?.until;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(until ?? ""))
      problems.push(`${where}缺到期日 until（YYYY-MM-DD）`);
    else if (until < today)
      problems.push(
        `${where}已于 ${until} 到期（负责票 ${entry.ticket}）：清掉欠账，或带理由顺延 until`,
      );
  }
  return problems;
}

const utcToday = () => new Date().toISOString().slice(0, 10);

if (process.argv.includes("--self-test")) {
  const ok = { reason: "r", ticket: "SIG-1", until: "2026-12-01" };
  const cases = [
    ["完整且未过期 → 绿", { ...ok }, false],
    ["缺 ticket → 红", { ...ok, ticket: undefined }, true],
    ["ticket 格式不对 → 红", { ...ok, ticket: "#12" }, true],
    ["缺 until → 红", { ...ok, until: undefined }, true],
    ["until 已过期 → 红", { ...ok, until: "2026-11-30" }, true],
    ["until 恰为今天 → 绿", { ...ok, until: "2026-12-01" }, false],
    ["缺 reason → 红", { ...ok, reason: "" }, true],
  ];
  const bad = [];
  for (const [label, entry, expectRed] of cases) {
    const red = checkDebtEntries("PENDING", [["x", entry]], "2026-12-01").length > 0;
    process.stdout.write(`${red === expectRed ? "✓" : "✗"} ${label}\n`);
    if (red !== expectRed) bad.push(label);
  }
  if (bad.length > 0) fail(`self-test ${bad.length}/${cases.length} 失败：${bad.join("、")}`);
  process.stdout.write(`\n✓ ci-fixtures self-test ${cases.length}/${cases.length} 绿\n`);
  process.exit(0);
}

function fail(message) {
  console.error(`✗ ci-fixtures：${message}`);
  process.exit(1);
}

const scripts = JSON.parse(readFileSync(resolve(REPO_ROOT, "package.json"), "utf8")).scripts ?? {};
const discovered = Object.keys(scripts).filter((name) => FIXTURE_SCRIPT.test(name));

// fail-closed：发现规则失灵（改名 / 正则写坏）时空集不许静默变绿。
if (discovered.length === 0) fail("一个 fixture / self-test 脚本都没发现（发现规则失灵？）");
const debtProblems = [
  ...checkDebtEntries("EXCLUDED", EXCLUDED, utcToday()),
  ...checkDebtEntries("PENDING", PENDING, utcToday()),
];
if (debtProblems.length > 0) fail(`欠账登记不合格：\n  - ${debtProblems.join("\n  - ")}`);
const staleExclusions = [...EXCLUDED.keys()].filter((name) => !(name in scripts));
if (staleExclusions.length > 0)
  fail(`EXCLUDED 登记了不存在的脚本（删掉过期豁免）：${staleExclusions.join(", ")}`);

const plan = [
  ...(process.argv.includes("--extra-only")
    ? []
    : discovered
        .filter((name) => !EXCLUDED.has(name))
        .map((name) => [name, "pnpm", ["run", name]])),
  ...EXTRA,
];

if (process.argv.includes("--list")) {
  for (const [label, cmd, args] of plan) console.log(`${label}\t${cmd} ${args.join(" ")}`);
  for (const [name, e] of EXCLUDED)
    console.log(`（不进 CI）${name}\t${e.reason}（${e.ticket}，至 ${e.until}）`);
  for (const [name, e] of PENDING)
    console.log(`（待接回）${name}\t${e.reason}（${e.ticket}，至 ${e.until}）`);
  process.exit(0);
}

const failed = [];
const timings = [];
for (const [label, cmd, args] of plan) {
  process.stdout.write(`\n── ${label}\n`);
  const start = Date.now();
  const result = spawnSync(cmd, args, { cwd: REPO_ROOT, stdio: "inherit" });
  const secs = Math.round((Date.now() - start) / 1000);
  const ok = result.status === 0;
  timings.push(`  ${String(secs).padStart(5)}s  ${label}${ok ? "" : "  ✗"}`);
  if (!ok) failed.push(label);
}

process.stdout.write(`\n── 分段计时（秒）\n${timings.join("\n")}\n`);
if (failed.length > 0) {
  console.error(`\n✗ ci-fixtures ${failed.length}/${plan.length} 红：${failed.join("、")}`);
  process.exit(1);
}
process.stdout.write(`\n✓ ci-fixtures ${plan.length}/${plan.length} 绿\n`);
