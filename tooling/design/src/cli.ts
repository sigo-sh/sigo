import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { readBoardSource } from "./board-source.ts";
import { readBoards } from "./boards.ts";
import { DESIGN_CHECKS, checkDesign } from "./check.ts";
import { compareOutput, planFixtures } from "./fixture-plan.ts";
import { generateDesign } from "./generate.ts";
import {
  LITERAL_BASELINE_PATH,
  countLiteralColors,
  findLiteralColors,
  shrinkLiteralBaseline,
} from "./literal-colors.ts";
import { readManifest } from "./manifest.ts";
import { renderShots } from "./render-shots.ts";
import { FIXED_THEME, customShot, renderStates } from "./shots.ts";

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
} else if (command === "render") {
  const usage =
    "用法：render [画板…] [--state 轴=值]… [--theme 主题] [--out 目录]。不带 --state 时渲染 manifest 记录的全部状态。";
  const positional: string[] = [];
  const state: Record<string, string> = {};
  let theme: string | undefined;
  let out: string | undefined;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) fail(`${arg} 缺少取值。${usage}`);
    index += 1;
    if (arg === "--state") {
      const [axis, ...rest] = value.split("=");
      if (!axis || rest.length === 0) fail(`--state 写成 轴=值：${value}`);
      state[axis] = rest.join("=");
    } else if (arg === "--theme") theme = value;
    else if (arg === "--out") out = value;
    else fail(`未知参数 ${arg}。${usage}`);
  }
  const read = readManifest(root);
  if (!read.ok) fail(read.problems.join("\n"));
  const { boards } = readBoards(root);
  const unknown = positional.filter((name) => !boards.some((board) => board.name === name));
  if (unknown.length > 0) fail(`没有这些画板：${unknown.join("、")}`);
  const chosen =
    positional.length > 0 ? boards.filter((board) => positional.includes(board.name)) : boards;
  const custom = Object.keys(state).length > 0;
  if (custom && chosen.length !== 1) fail("--state 只能配一张画板");
  const targets = chosen.flatMap((board) => {
    for (const axis of Object.keys(state)) {
      const known = board.axes.find((item) => item.name === axis);
      if (!known)
        fail(`${board.name} 没有状态轴 ${axis}：${board.axes.map((item) => item.name).join("、")}`);
      if (!known.options.includes(state[axis]!))
        fail(`${board.name} 的 ${axis} 没有取值 ${state[axis]}：${known.options.join("、")}`);
    }
    const themes = theme ? [theme] : board.themes.length > 0 ? board.themes : [FIXED_THEME];
    const shots = custom
      ? themes.map((item) => customShot(state, item))
      : renderStates(board, read.manifest.entries).filter((shot) => !theme || shot.theme === theme);
    return shots.map((shot) => ({ board, shot }));
  });
  // 绝对路径原样使用，相对路径按仓库根解析
  const outDir = out === undefined ? undefined : resolve(root, out);
  const written = await renderShots(
    root,
    targets,
    outDir === undefined
      ? {}
      : { out: (target) => join(outDir, target.board.name, target.shot.file) },
  );
  const shown = (dir: string) => (relative(root, dir).startsWith("..") ? dir : relative(root, dir));
  const dirs = [...new Set(written.map((file) => shown(dirname(file))))];
  console.log(
    `已渲染 ${written.length} 张（2×）到 ${dirs.length === 1 ? dirs[0] : `${dirs.length} 个目录（${dirname(dirs[0] ?? "")}/<画板>/）`}`,
  );
} else if (command === "fixtures") {
  const dryRun = args.includes("--dry-run");
  const positional: string[] = [];
  const options = new Map<string, string>();
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "--dry-run") continue;
    if (arg.startsWith("--")) {
      const name = arg.slice(2);
      if (!["out", "gallery-origin"].includes(name))
        fail(
          `未知参数 ${arg}。用法：fixtures [画板…] [--out 目录] [--gallery-origin URL] [--dry-run]`,
        );
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) fail(`${arg} 缺少取值`);
      options.set(name, value);
      index += 1;
    } else {
      positional.push(arg);
    }
  }
  const read = readManifest(root);
  if (!read.ok) fail(read.problems.join("\n"));
  const { boards } = readBoards(root);
  const unknown = positional.filter((name) => !boards.some((board) => board.name === name));
  if (unknown.length > 0) fail(`没有这些画板：${unknown.join("、")}`);
  const galleryOrigin = options.get("gallery-origin");
  const rows = planFixtures(boards, read.manifest.entries, {
    boardNames: positional,
    ...(galleryOrigin === undefined ? {} : { galleryOrigin }),
  });
  const outDir = options.get("out") ?? ".scratch/design-review";
  const absoluteOut = resolve(root, outDir);
  mkdirSync(absoluteOut, { recursive: true });
  const sideBySide = join(root, ".agents/skills/design-review/side-by-side.mjs");
  const lines = [
    "# 设计对照清单",
    "",
    `由 manifest 的 fixture 生成：${rows.filter((row) => row.kind === "auto").length} 行可自动对照，${rows.filter((row) => row.kind === "manual").length} 行需手动取图。`,
    "",
  ];
  const auto: string[] = [];
  const manual: string[] = [];
  let failed = 0;
  if (!dryRun) {
    // 画板 PNG 是构建产物：先按对照行渲染，保证右栏是当前源码
    const seen = new Set<string>();
    const targets = rows.flatMap((row) => {
      const board = boards.find((candidate) => candidate.name === row.board);
      if (row.kind !== "auto" || !board || seen.has(row.boardShot)) return [];
      seen.add(row.boardShot);
      return [
        { board, shot: { file: basename(row.boardShot), state: row.state, theme: row.theme } },
      ];
    });
    if (targets.length > 0) await renderShots(root, targets);
  }
  for (const row of rows) {
    const label = `${row.board} · ${
      Object.entries(row.state)
        .map(([axis, value]) => `${axis}=${value}`)
        .join("，") || "默认"
    } · ${row.theme} · ${row.platform}`;
    if (row.kind === "auto") {
      const board = boards.find((candidate) => candidate.name === row.board);
      const output = compareOutput(absoluteOut, row);
      const relativeOutput = relative(root, output);
      if (dryRun) {
        auto.push(`- [ ] ${label}：待自动对照（${row.url} → ${relativeOutput}）`);
        continue;
      }
      const command = [
        sideBySide,
        "--impl",
        row.url!,
        "--board",
        join(root, row.boardShot),
        "--out",
        output,
        "--selector",
        row.selector!,
        "--theme",
        row.theme === "fixed" ? "dark" : row.theme,
        "--title",
        label,
        ...(board?.size === undefined
          ? []
          : ["--size", `${board.size.width}x${board.size.height}`]),
      ];
      try {
        const output = execFileSync(process.execPath, command, { cwd: root, encoding: "utf8" });
        process.stdout.write(output);
        const diff = /^差异：(.+)$/m.exec(output)?.[1] ?? "未计算";
        auto.push(`- [x] ${label}：${relativeOutput}（差异 ${diff}）`);
      } catch (error) {
        failed += 1;
        auto.push(
          `- [ ] ${label}：对照失败（${error instanceof Error ? error.message : String(error)}）`,
        );
      }
    } else {
      manual.push(
        `- [ ] ${label}：${row.note}${row.command === undefined ? "" : `；\`${row.command}\``}`,
      );
    }
  }
  lines.push(
    "## 自动对照",
    auto.length > 0 ? auto.join("\n") : "没有可自动对照的行。",
    "",
    "## 需手动取图",
    manual.length > 0 ? manual.join("\n") : "没有。",
    "",
  );
  const planPath = join(absoluteOut, "plan.md");
  writeFileSync(planPath, `${lines.join("\n")}\n`);
  console.log(`对照清单：${planPath.slice(root.length + 1)}`);
  if (failed > 0) fail(`${failed} 行自动对照失败，见 ${planPath}`);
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
    "用法：node tooling/design/src/cli.ts check [--verbose|--strict]|generate|render [画板…] [--state 轴=值]… [--theme 主题] [--out 目录]|baseline|fixtures [画板…] [--out 目录] [--gallery-origin URL] [--dry-run]",
  );
  process.exit(2);
}
