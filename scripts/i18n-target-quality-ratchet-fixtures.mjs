#!/usr/bin/env node
// i18n-target-quality-ratchet-fixtures.mjs — 棘轮比对规则的红绿环（SIG-164）。
// 前半段测比对纯函数；后半段端到端：闸真的从换根后的 baseline 文件读、按格比、--update-baseline 真的落盘。
//
// 用法：node scripts/i18n-target-quality-ratchet-fixtures.mjs
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import {
  BASELINE_FILE,
  buildFullTree,
  runGate,
  withOneMissing,
} from "./i18n-target-quality-fixture-tree.mjs";
import { diffAgainstBaseline, sortedTally } from "./i18n-target-quality-ratchet.mjs";

const cell = (count) => ({ "de-DE": { "missing-translation": count } });
const cases = [
  ["持平 → 无增无减", cell(3), cell(3), { grown: 0, shrunk: 0 }],
  ["变多 → grown", cell(3), cell(4), { grown: 1, shrunk: 0 }],
  ["变少 → shrunk", cell(3), cell(2), { grown: 0, shrunk: 1 }],
  ["baseline 缺格按 0（新类别出现即红）", {}, cell(1), { grown: 1, shrunk: 0 }],
  ["当前缺格按 0（整类清零算下降）", cell(2), {}, { grown: 0, shrunk: 1 }],
  [
    "别的格下降抵不掉这一格上升",
    { "de-DE": { "missing-translation": 5, whitespace: 5 } },
    { "de-DE": { "missing-translation": 6, whitespace: 0 } },
    { grown: 1, shrunk: 1 },
  ],
];

let failed = 0;
for (const [name, baseline, tally, expected] of cases) {
  const { grown, shrunk } = diffAgainstBaseline(baseline, tally);
  const ok = grown.length === expected.grown && shrunk.length === expected.shrunk;
  process.stdout.write(`${ok ? "✓" : "✗"} ${name}\n`);
  if (!ok) failed += 1;
}

const sorted = JSON.stringify(sortedTally({ "zh-CN": { b: 1, a: 2 }, "de-DE": { c: 3 } }));
const sortedOk = sorted === JSON.stringify({ "de-DE": { c: 3 }, "zh-CN": { a: 2, b: 1 } });
process.stdout.write(`${sortedOk ? "✓" : "✗"} baseline 键序稳定（locale、类别各自排序）\n`);
if (!sortedOk) failed += 1;

/** 在全集假树上跑一次闸；`check` 返回 null = 通过，否则为失败说明。 */
function e2e(name, mutate, args, check) {
  const root = buildFullTree(mutate);
  try {
    const problem = check(runGate(root, args), root);
    process.stdout.write(`${problem === null ? "✓" : "✗"} 端到端：${name}\n`);
    if (problem !== null) {
      failed += 1;
      console.error(problem);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const missingOf = (table) => table["de-DE"]?.["missing-translation"] ?? 0;
const readBaseline = (root) => JSON.parse(readFileSync(join(root, BASELINE_FILE), "utf8"));

// 全集「干净」树在真规则下自带底噪（中文样本触发 foreign-script、真豁免在假树里成死豁免）。
// 用空 baseline 跑一次，从「0 → N」报告读出底噪，下面只在 de-DE 缺译这一格做文章。
const noise = {};
e2e(
  "读底噪",
  (tree) => (tree.baseline = {}),
  ["--ratchet"],
  (r) => {
    for (const [, locale, kind, n] of r.output.matchAll(/^ {2}(\S+) (\S+): 0 → (\d+)/gm)) {
      noise[locale] = { ...noise[locale], [kind]: Number(n) };
    }
    return missingOf(noise) === 0 ? null : `干净树不该有 de-DE 缺译\n${r.output}`;
  },
);
const withMissing = (count) => ({
  ...noise,
  "de-DE": { ...noise["de-DE"], "missing-translation": count },
});
const oneMissing = (baseline) => (tree) => (withOneMissing(tree), (tree.baseline = baseline));

e2e("持平 → 绿", oneMissing(withMissing(1)), ["--ratchet"], (r) =>
  r.code === 0 ? null : `期望绿，实得 exit ${r.code}\n${r.output}`,
);
e2e("新增缺译 → 红并点名格子", oneMissing(noise), ["--ratchet"], (r) =>
  r.code !== 0 && r.output.includes("de-DE missing-translation: 0 → 1") ? null : r.output,
);
e2e("缺 baseline 文件按全 0 比 → 红", withOneMissing, ["--ratchet"], (r) =>
  r.code !== 0 ? null : r.output,
);
e2e("下降 → 绿并提示收紧", oneMissing(withMissing(2)), ["--ratchet"], (r) =>
  r.code === 0 && r.output.includes("可跑") ? null : r.output,
);
e2e(
  "带 locale 参数 → 拒跑",
  (tree) => (tree.baseline = noise),
  ["--ratchet", "de-DE"],
  (r) => (r.code !== 0 ? null : r.output),
);
e2e("--update-baseline 遇上升 → 拒写", oneMissing(noise), ["--update-baseline"], (r, root) =>
  r.code !== 0 && missingOf(readBaseline(root)) === 0 ? null : r.output,
);
e2e(
  "--update-baseline 收紧到当前计数",
  oneMissing(withMissing(5)),
  ["--update-baseline"],
  (r, root) => (r.code === 0 && missingOf(readBaseline(root)) === 1 ? null : r.output),
);

if (failed > 0) {
  console.error(`\n✗ i18n target-quality 棘轮自检失败 ${failed} 项`);
  process.exit(1);
}
process.stdout.write("✓ i18n target-quality 棘轮自检全部通过。\n");
