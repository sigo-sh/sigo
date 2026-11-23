#!/usr/bin/env node
// shell-percent-unit-baseline.mjs — 壳内 ×100 / ÷100 存量 baseline 的生成与核对（ADR-0331 §4，SIG-150）。
//
// 规则 `shell-convergence/no-percent-unit-math` 自带双向棘轮（超额报错、低于额度报「baseline 过期」），
// 本脚本负责拿「全量真值」：以 `SHELL_PERCENT_UNIT_BASELINE=off` 只装这一条规则跑已跟踪文件，
// 不加载仓库 config（避开 type-aware 的分钟级开销与 OOM 少算风险）。
//
// 用法：
//   node scripts/shell-percent-unit-baseline.mjs            // check：现状与 baseline 逐文件一致才绿
//   node scripts/shell-percent-unit-baseline.mjs --update   // 重写 baseline；条数上升 / 新文件 → 拒绝（只许减不许增）
//                                                           // 首次落闸（baseline 不存在）例外，整体冻存量
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import tsParser from "@typescript-eslint/parser";
import { ESLint } from "eslint";

import {
  SHELL_PERCENT_UNIT_BASELINE_PATH,
  SHELL_PERCENT_UNIT_FILES,
  shellConvergence,
} from "@sigla/eslint-rules/shell-convergence";

import { expandBraces } from "./arch-glob-coverage.mjs";

process.env.SHELL_PERCENT_UNIT_BASELINE = "off";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function trackedFiles() {
  const files = new Set();
  for (const glob of SHELL_PERCENT_UNIT_FILES.flatMap(expandBraces)) {
    const out = execFileSync("git", ["ls-files", "--", `:(glob)${glob}`], {
      cwd: ROOT,
      encoding: "utf8",
    });
    for (const file of out.split("\n").filter(Boolean)) files.add(file);
  }
  return [...files].sort();
}

async function collect() {
  const eslint = new ESLint({
    cwd: ROOT,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ["**/*.{ts,tsx}"],
        languageOptions: {
          parser: tsParser,
          parserOptions: { ecmaFeatures: { jsx: true }, sourceType: "module" },
        },
        plugins: { "shell-convergence": shellConvergence },
        rules: { "shell-convergence/no-percent-unit-math": "error" },
      },
    ],
  });
  const files = trackedFiles();
  const results = await eslint.lintFiles(files);
  const counts = {};
  for (const result of results) {
    const fatal = result.messages.find((m) => m.fatal);
    // fail-closed：解析失败不能读成「零命中」，否则棘轮会把少算写进 baseline。
    if (fatal)
      throw new Error(`${path.relative(ROOT, result.filePath)} 解析失败：${fatal.message}`);
    const hits = result.messages.filter(
      (m) => m.ruleId === "shell-convergence/no-percent-unit-math",
    ).length;
    if (hits > 0) counts[path.relative(ROOT, result.filePath)] = hits;
  }
  return { counts, scanned: files.length };
}

function readBaseline() {
  if (!fs.existsSync(SHELL_PERCENT_UNIT_BASELINE_PATH)) return null;
  return JSON.parse(fs.readFileSync(SHELL_PERCENT_UNIT_BASELINE_PATH, "utf8")).violations ?? {};
}

const { counts, scanned } = await collect();
if (scanned === 0) {
  console.error("壳内 ×100 baseline 探针已失活：一个文件都没扫到");
  process.exit(1);
}
const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
const baseline = readBaseline();

if (process.argv.includes("--update")) {
  const regressions = Object.entries(counts).filter(
    ([file, n]) => baseline !== null && n > (baseline[file] ?? 0),
  );
  if (regressions.length > 0) {
    console.error(
      "baseline 只许减不许增，这些 ×100 / ÷100 是新增的，先改用 formatRatioPercent / calculator：",
    );
    for (const [file, n] of regressions) console.error(`- ${file}：${baseline[file] ?? 0} → ${n}`);
    process.exit(1);
  }
  const generatedAt = baseline === null ? new Date().toISOString() : undefined;
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(
    SHELL_PERCENT_UNIT_BASELINE_PATH,
    `${JSON.stringify({ ...(generatedAt ? { generatedAt } : {}), totalViolations: total, violations: sorted }, null, 2)}\n`,
  );
  console.log(`✓ 壳内 ×100 baseline 已更新：${Object.keys(sorted).length} 文件 / ${total} 处`);
  process.exit(0);
}

if (baseline === null) {
  console.error("baseline 不存在，落闸时跑一次 --update 冻存量");
  process.exit(1);
}
const diffs = [];
for (const file of new Set([...Object.keys(counts), ...Object.keys(baseline)])) {
  const actual = counts[file] ?? 0;
  const frozen = baseline[file] ?? 0;
  if (actual !== frozen)
    diffs.push(
      `- ${file}：baseline ${frozen} / 现状 ${actual}${actual < frozen ? "（过期，跑 --update 收紧）" : "（新增）"}`,
    );
}
if (diffs.length > 0) {
  console.error(`壳内 ×100 / ÷100 baseline 不一致：\n${diffs.join("\n")}`);
  process.exit(1);
}
console.log(`✓ 壳内 ×100 / ÷100：${scanned} 文件，baseline 内 ${total} 处存量（无新增、无过期）`);
