import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { readBoardSource } from "./board-source.ts";
import { readBoards } from "./boards.ts";
import { DESIGN_CHECKS, checkDesign } from "./check.ts";
import { generateDesign } from "./generate.ts";
import {
  LITERAL_BASELINE_PATH,
  countLiteralColors,
  findLiteralColors,
  shrinkLiteralBaseline,
} from "./literal-colors.ts";
import { readManifest } from "./manifest.ts";
import { recordShots, shotsRecordPath } from "./shots.ts";

// pnpm design:* 的入口：仓库根固定为本文件往上三级。
const root = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
const [command, ...args] = process.argv.slice(2);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (command === "generate") {
  generateDesign(root, { format: join(root, "node_modules/.bin/oxfmt") });
  console.log(
    "已从 docs/design/manifest.json 重写 docs/design/README.md 的生成区块，并从画板源码重新导出 docs/design/export/*.spec.md。",
  );
} else if (command === "check") {
  const strict = args.includes("--strict");
  const verbose = strict || args.includes("--verbose");
  const problems = checkDesign(root);
  const errors = problems.filter((problem) => problem.level === "error");
  const warnings = problems.filter((problem) => problem.level === "warning");
  if (warnings.length > 0) {
    console.warn(
      `design:check 有 ${warnings.length} 条提示${strict ? "（--strict 下算失败）" : "（pending，不算失败）"}：`,
    );
    const shown = verbose ? warnings : warnings.slice(0, 3);
    for (const problem of shown) console.warn(`  [${problem.check}] ${problem.message}`);
    if (shown.length < warnings.length) {
      console.warn(`  … 另有 ${warnings.length - shown.length} 条，加 --verbose 查看全部`);
    }
  }
  if (errors.length > 0) {
    console.error(`design:check 发现 ${errors.length} 个问题：`);
    for (const problem of errors) console.error(`  [${problem.check}] ${problem.message}`);
  }
  if (errors.length > 0 || (strict && warnings.length > 0)) process.exit(1);
  console.log(`design:check 通过（${DESIGN_CHECKS.map((check) => check.name).join("、")}）。`);
} else if (command === "shots") {
  const read = readManifest(root);
  if (!read.ok) fail(read.problems.join("\n"));
  const { boards } = readBoards(root);
  const wanted = args.filter((arg) => !arg.startsWith("-"));
  const unknown = wanted.filter((name) => !boards.some((board) => board.name === name));
  if (unknown.length > 0) fail(`没有这些画板：${unknown.join("、")}`);
  for (const board of boards) {
    if (wanted.length > 0 && !wanted.includes(board.name)) continue;
    const { recorded, expected } = recordShots(root, board, read.manifest);
    if (wanted.length > 0 || recorded > 0) {
      console.log(`${shotsRecordPath(board.name)}：登记 ${recorded}/${expected} 张`);
    }
  }
} else if (command === "baseline") {
  const { boards } = readBoards(root);
  const current = Object.fromEntries(
    boards.map((board) => [
      board.name,
      countLiteralColors(findLiteralColors(readBoardSource(root, board.file))),
    ]),
  );
  const baseline = shrinkLiteralBaseline(root, current);
  const total = Object.values(baseline.boards)
    .flatMap((counts) => Object.values(counts))
    .reduce((sum, count) => sum + count, 0);
  console.log(`已收紧 ${LITERAL_BASELINE_PATH}：剩 ${total} 处存量字面色值。`);
} else {
  console.error(
    "用法：node tooling/design/src/cli.ts check [--verbose|--strict]|generate|shots [画板…]|baseline",
  );
  process.exit(2);
}
