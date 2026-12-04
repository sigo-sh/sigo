// pnpm check:full / pnpm check 记录：按工作区内容的 tree hash 存，所有 worktree 共用 <git common dir>/sigo-check/。
// - <tree>.json：整份质量门（pnpm check:full，含全量 Playwright）记录，close（最终 done）只认这份。
// - quick-<tree>.json：快档（pnpm check，不含 Playwright）记录，供 close --in-review 与 land 复用，不冒充全量凭据。
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { commonDir, dirtyPaths, headTree, listPaths, workingTree } from "./git.mjs";
import { summarizePlaywright } from "./playwright-summary.mjs";

/** 真正的质量门步骤（快档 `pnpm check` + 全量 Playwright）；`pnpm check:full` 包一层排队、写记录。 */
export const CHECK_SCRIPT = "check:full:run";

export function recordPath(cwd, tree) {
  return join(commonDir(cwd), "sigo-check", `${tree}.json`);
}

export function quickRecordPath(cwd, tree) {
  return join(commonDir(cwd), "sigo-check", `quick-${tree}.json`);
}

export function readRecord(cwd, tree) {
  const file = recordPath(cwd, tree);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

export function readQuickRecord(cwd, tree) {
  const file = quickRecordPath(cwd, tree);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

function writeJsonRecord(file, record) {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

function writeRecord(cwd, record) {
  writeJsonRecord(recordPath(cwd, record.tree), record);
}

export function writeQuickRecord(cwd, record) {
  writeJsonRecord(quickRecordPath(cwd, record.tree), record);
}

/**
 * 跑整份质量门并记录。跑的过程中工作区内容变了（格式化、生成物入库）就不记，避免记录与代码不符。
 * @returns {number} 质量门退出码；内容漂移时为 1
 */
export function runCheck(cwd, { run = defaultRun, now = () => new Date(), lock = checkLock } = {}) {
  const release = lock(cwd);
  try {
    const tree = workingTree(cwd);
    const startedAt = now();
    const result = run(cwd);
    const { status, playwright } = typeof result === "number" ? { status: result } : result;
    const finishedAt = now();
    if (workingTree(cwd) !== tree) {
      process.stderr.write(
        "✗ pnpm check:full 期间工作区内容变了，不写记录；确认改动后重跑 pnpm check:full\n",
      );
      return status === 0 ? 1 : status;
    }
    writeRecord(cwd, {
      tree,
      ok: status === 0,
      exitCode: status,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      ...(playwright && { playwright }),
    });
    process.stderr.write(
      `${status === 0 ? "✓" : "✗"} pnpm check:full 记录 tree ${tree.slice(0, 10)}\n`,
    );
    return status;
  } finally {
    release();
  }
}

/**
 * 整份质量门同一时刻只跑一份：所有 worktree 共用 <git common dir>/sigo-check/run.lock。
 * 并行的 implementer 各跑一份时负载冲到 100 以上，Playwright 随机超时，单跑又全绿；排队比重跑省。
 * 锁文件记持有者 pid，持有者已退出就视为过期接手。
 * @returns {() => void} 释放锁
 */
export function checkLock(cwd, { wait = sleep, alive = isAlive, log = logWaiting } = {}) {
  const file = join(commonDir(cwd), "sigo-check", "run.lock");
  mkdirSync(join(file, ".."), { recursive: true });
  let announced = false;
  for (;;) {
    try {
      writeFileSync(file, `${process.pid}\n`, { flag: "wx" });
      return () => {
        if (readHolder(file) === process.pid) rmSync(file, { force: true });
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const holder = readHolder(file);
    if (holder === null || !alive(holder)) {
      rmSync(file, { force: true });
      continue;
    }
    if (!announced) log(holder);
    announced = true;
    wait(2000);
  }
}

function readHolder(file) {
  try {
    const pid = Number.parseInt(readFileSync(file, "utf8"), 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function logWaiting(holder) {
  process.stderr.write(`… 另一份质量门正在跑（pid ${holder}），排队等它结束\n`);
}

function defaultRun(cwd) {
  const dir = mkdtempSync(join(tmpdir(), "sigo-check-"));
  const report = join(dir, "playwright.json");
  try {
    const { status } = spawnSync("pnpm", ["run", "--silent", CHECK_SCRIPT], {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        SIGO_CHECK_LOCK_HELD: "1",
        SIGO_CHECK_PLAYWRIGHT_REPORT: "1",
        PLAYWRIGHT_JSON_OUTPUT_FILE: report,
      },
    });
    if (!existsSync(report)) {
      if (status === 0) process.stderr.write("全量检查通过，但未生成 Playwright 报告。\n");
      return { status: status ?? 1 };
    }
    try {
      return {
        status: status ?? 1,
        playwright: summarizePlaywright(JSON.parse(readFileSync(report, "utf8"))),
      };
    } catch (error) {
      process.stderr.write(`无法读取 Playwright 汇总：${error.message}\n`);
      return { status: status ?? 1 };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function proofFor(cwd, ref, { read, label }) {
  if (ref === "HEAD") {
    const dirty = dirtyPaths(cwd);
    if (dirty.length > 0) return { ok: false, reason: `工作区不干净：${listPaths(dirty)}` };
  }
  const tree = headTree(cwd, ref);
  const record = read(cwd, tree);
  if (!record) return { ok: false, reason: `${ref} 的代码树没跑过 ${label}` };
  if (!record.ok)
    return {
      ok: false,
      reason: `${ref} 的代码树 ${label} 失败（退出码 ${record.exitCode}）`,
    };
  return { ok: true, record };
}

/**
 * ref（默认 HEAD）的代码树有没有绿的全量 check:full 记录。只看 HEAD 时还要求工作区干净。
 * @returns {{ok: true, record: object} | {ok: false, reason: string}}
 */
export function checkProof(cwd, ref = "HEAD") {
  return proofFor(cwd, ref, { read: readRecord, label: "pnpm check:full" });
}

/**
 * ref（默认 HEAD）的代码树有没有绿的快档 check 记录。与全量记录独立，绝不用于最终 done。
 * @returns {{ok: true, record: object} | {ok: false, reason: string}}
 */
export function quickCheckProof(cwd, ref = "HEAD") {
  return proofFor(cwd, ref, { read: readQuickRecord, label: "pnpm check" });
}
