// 快档与完整质量门共用锁；完整质量门持锁时直接执行，避免递归排队。
// 独立运行且位于带 HEAD 的 git 仓库时，按工作区 tree hash 写入独立快档记录（quick-<tree>.json），供 close --in-review 复用。
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { checkLock, writeQuickRecord } from "./check.mjs";
import { workingTree } from "./git.mjs";

function tryWorkingTree(cwd) {
  try {
    return workingTree(cwd);
  } catch {
    // 非 git 目录或尚无 HEAD 提交的空仓库跳过记录，不影响快档本身执行。
    return null;
  }
}

export function runQuickCheck(
  cwd,
  {
    held = process.env.SIGO_CHECK_LOCK_HELD === "1",
    lock = checkLock,
    run = runScript,
    now = () => new Date(),
  } = {},
) {
  const release = held ? () => {} : lock(cwd);
  try {
    const tree = held ? null : tryWorkingTree(cwd);
    const startedAt = now();
    const status = run(cwd);
    const finishedAt = now();
    if (tree !== null) {
      if (tryWorkingTree(cwd) !== tree) {
        process.stderr.write(
          "✗ pnpm check 期间工作区内容变了，不写记录；确认改动后重跑 pnpm check\n",
        );
      } else {
        writeQuickRecord(cwd, {
          tree,
          ok: status === 0,
          exitCode: status,
          startedAt: startedAt.toISOString(),
          finishedAt: finishedAt.toISOString(),
          durationMs: finishedAt.getTime() - startedAt.getTime(),
        });
        process.stderr.write(
          `${status === 0 ? "✓" : "✗"} pnpm check 记录 tree ${tree.slice(0, 10)}\n`,
        );
      }
    }
    return status;
  } finally {
    release();
  }
}

function runScript(cwd) {
  return spawnSync("pnpm", ["run", "--silent", "check:run"], { cwd, stdio: "inherit" }).status ?? 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = runQuickCheck(process.cwd());
}
