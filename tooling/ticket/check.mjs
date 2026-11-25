// pnpm check 记录：按工作区内容的 tree hash 存，证明「这份代码树跑过整份质量门且全绿」。
// 记录在 <git common dir>/sigo-check/<tree>.json，所有 worktree 共用；同一份 tree 在哪个检出跑过都算数。
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

import { commonDir, dirtyPaths, headTree, listPaths, workingTree } from "./git.mjs";

/** 真正的质量门步骤；`pnpm check` 包一层写记录。 */
export const CHECK_SCRIPT = "check:run";

export function recordPath(cwd, tree) {
  return join(commonDir(cwd), "sigo-check", `${tree}.json`);
}

export function readRecord(cwd, tree) {
  const file = recordPath(cwd, tree);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

function writeRecord(cwd, record) {
  const file = recordPath(cwd, record.tree);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

/**
 * 跑整份质量门并记录。跑的过程中工作区内容变了（格式化、生成物入库）就不记，避免记录与代码不符。
 * @returns {number} 质量门退出码；内容漂移时为 1
 */
export function runCheck(cwd, { run = defaultRun, now = () => new Date() } = {}) {
  const tree = workingTree(cwd);
  const startedAt = now();
  const status = run(cwd);
  const finishedAt = now();
  const after = workingTree(cwd);
  if (after !== tree) {
    process.stderr.write("✗ pnpm check 期间工作区内容变了，不写记录；确认改动后重跑 pnpm check\n");
    return status === 0 ? 1 : status;
  }
  writeRecord(cwd, {
    tree,
    ok: status === 0,
    exitCode: status,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedAt.getTime(),
  });
  process.stderr.write(`${status === 0 ? "✓" : "✗"} pnpm check 记录 tree ${tree.slice(0, 10)}\n`);
  return status;
}

function defaultRun(cwd) {
  return (
    spawnSync("pnpm", ["run", "--silent", CHECK_SCRIPT], { cwd, stdio: "inherit" }).status ?? 1
  );
}

/**
 * ref（默认 HEAD）的代码树有没有绿的 check 记录。只看 HEAD 时还要求工作区干净。
 * @returns {{ok: true, record: object} | {ok: false, reason: string}}
 */
export function checkProof(cwd, ref = "HEAD") {
  if (ref === "HEAD") {
    const dirty = dirtyPaths(cwd);
    if (dirty.length > 0) return { ok: false, reason: `工作区不干净：${listPaths(dirty)}` };
  }
  const tree = headTree(cwd, ref);
  const record = readRecord(cwd, tree);
  if (!record) return { ok: false, reason: `${ref} 的代码树没跑过 pnpm check` };
  if (!record.ok)
    return { ok: false, reason: `${ref} 的代码树 pnpm check 失败（退出码 ${record.exitCode}）` };
  return { ok: true, record };
}
