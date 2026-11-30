// 快档与完整质量门共用锁；完整质量门持锁时直接执行，避免递归排队。
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { checkLock } from "./check.mjs";

export function runQuickCheck(
  cwd,
  { held = process.env.SIGO_CHECK_LOCK_HELD === "1", lock = checkLock, run = runScript } = {},
) {
  const release = held ? () => {} : lock(cwd);
  try {
    return run(cwd);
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
