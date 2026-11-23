#!/usr/bin/env node
// 定出父票的实现 worktree：续跑就复用，没有就从 origin/develop 新建并装依赖。
//
//   worktree.mjs <PARENT> [--branch <分支名>] [--here]
//
//   --here      不建 worktree，就用当前检出（大佬明确要求时才传）
//   --branch    新建时的分支名，默认 feat/<父票号小写>；按性质选前缀 feat/ fix/ refactor/。
//               必须含父票号（如 refactor/sig-23-social）：续跑靠它在排票前认出这个 worktree
//
// 判定顺序（resolveWorktree，纯函数）：
//   1. --here → 当前检出
//   2. 某个 worktree 已有该父票的状态文件 → 复用（续跑）
//   3. 某个 worktree 的分支名含父票号 → 复用（排过票前就被建过）
//   4. 否则新建：主仓根跑 `/worktree` 的 worktree-manager.sh create，再 pnpm install
//
// 输出契约：stdout 只有最后一行 = 实现 worktree 的绝对路径；过程日志走 stderr。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 分支名里票号作为完整片段出现（sig-2 不误中 sig-20）。 */
export function branchCarries(branch, parent) {
  return new RegExp(`(^|/|-)${parent.toLowerCase()}($|/|-)`).test(branch.toLowerCase());
}

/**
 * @param {{ parent: string, here: boolean, current: string, branch?: string,
 *           worktrees: { path: string, branch: string | null, hasState: boolean }[] }} input
 * @returns {{ action: "use" | "create", path?: string, branch?: string, reason: string }}
 */
export function resolveWorktree({ parent, here, current, branch, worktrees }) {
  if (here) return { action: "use", path: current, reason: "--here：用当前检出" };
  const key = parent.toLowerCase();
  const withState = worktrees.find((worktree) => worktree.hasState);
  if (withState) return { action: "use", path: withState.path, reason: "已有状态文件，续跑" };
  const named = worktrees.find((worktree) => branchCarries(worktree.branch ?? "", parent));
  if (named) return { action: "use", path: named.path, reason: `分支 ${named.branch} 已存在` };
  return { action: "create", branch: branch ?? `feat/${key}`, reason: "没有现成 worktree，新建" };
}

/** `git worktree list --porcelain` → [{ path, branch }]，第一条是主仓。 */
export function parseWorktreeList(porcelain) {
  return porcelain
    .split("\n\n")
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const lines = block.split("\n");
      const at = (prefix) => lines.find((line) => line.startsWith(prefix))?.slice(prefix.length);
      const ref = at("branch ");
      return { path: at("worktree "), branch: ref ? ref.replace(/^refs\/heads\//, "") : null };
    });
}

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", ...opts }).trim();

function stateExists(worktreePath, parent) {
  const gitDir = path.resolve(
    worktreePath,
    sh("git", ["-C", worktreePath, "rev-parse", "--git-dir"]),
  );
  return fs.existsSync(path.join(gitDir, "ticket-pipeline", `${parent}.json`));
}

function main(argv) {
  const parent = argv[0];
  if (!parent || parent.startsWith("--")) {
    process.stderr.write("用法：worktree.mjs <PARENT> [--branch <分支名>] [--here]\n");
    process.exit(2);
  }
  const here = argv.includes("--here");
  const branchAt = argv.indexOf("--branch");
  const branch = branchAt === -1 ? undefined : argv[branchAt + 1];
  if (branch !== undefined && !branchCarries(branch, parent)) {
    process.stderr.write(
      `--branch 必须含父票号 ${parent.toLowerCase()}（如 refactor/${parent.toLowerCase()}-<短名>）\n`,
    );
    process.exit(2);
  }

  const listed = parseWorktreeList(sh("git", ["worktree", "list", "--porcelain"]));
  const mainRoot = listed[0].path;
  const decision = resolveWorktree({
    parent,
    here,
    current: sh("git", ["rev-parse", "--show-toplevel"]),
    branch,
    worktrees: listed.map((worktree) => ({
      ...worktree,
      hasState: stateExists(worktree.path, parent),
    })),
  });
  process.stderr.write(`${parent}：${decision.reason}\n`);

  if (decision.action === "use") {
    process.stdout.write(`${decision.path}\n`);
    return;
  }

  // worktree-manager.sh 禁止在 worktree 里再建 worktree：一律从主仓根跑
  const created = sh(
    "bash",
    [
      path.join(mainRoot, ".claude/skills/worktree/worktree-manager.sh"),
      "create",
      decision.branch,
      "origin/develop",
    ],
    { cwd: mainRoot, stdio: ["ignore", "pipe", "inherit"] },
  )
    .split("\n")
    .at(-1);
  // 子会话的 pre-commit 要依赖：派活前装好，不放后台
  execFileSync("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], {
    cwd: created,
    stdio: ["ignore", process.stderr, "inherit"],
  });
  process.stdout.write(`${created}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2));
}
