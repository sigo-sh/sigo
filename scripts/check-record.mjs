#!/usr/bin/env node
// `pnpm check` 每轮的机读结果：哪个提交、工作区干不干净、跑了哪些 job、各自红绿。
//
//   写：scripts/check.mjs 跑完落 node_modules/.cache/sigla-check/<时间>/result.json，并覆盖同目录上一级的 latest.json
//   读：ticket-pipeline 的 tick-gate.mjs 勾合入闸 AC 前核对——AC 写的是「本地 pnpm check 绿」，
//       脚本自己确认，不信调用方传进来的 sha（SIG-53 复盘：曾在 fixtures 还红的提交上勾了 AC）。
//
//   node scripts/check-record.mjs --self-test   判据红绿环（进 CI fixtures job，自动发现）
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CHECK_CACHE_DIR = "node_modules/.cache/sigla-check";

/**
 * @typedef {{ name: string, status: "green" | "red" | "skipped" }} JobResult
 * @typedef {{ sha: string, tree: string, dirty: boolean, only: string[] | null, full: boolean, finishedAt: string, jobs: JobResult[] }} CheckRecord
 */

/** check.mjs 的 runJobs 结果 → 机读记录。 */
export function toCheckRecord({ sha, tree, dirty, only, full, results, finishedAt }) {
  return {
    sha,
    tree,
    dirty,
    only: only?.length ? only : null,
    full,
    finishedAt,
    jobs: results.map((r) => ({
      name: r.name,
      status: r.skipped ? "skipped" : r.failedStep ? "red" : "green",
    })),
  };
}

/** 写本轮结果并刷新 latest.json。 */
export function writeCheckRecord(repoRoot, logDir, record) {
  const body = `${JSON.stringify(record, null, 2)}\n`;
  writeFileSync(path.join(logDir, "result.json"), body);
  const cacheDir = path.join(repoRoot, CHECK_CACHE_DIR);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(path.join(cacheDir, "latest.json"), body);
}

/** 读 latest.json；没有返回 null。 */
export function readLatestCheckRecord(repoRoot) {
  try {
    return JSON.parse(readFileSync(path.join(repoRoot, CHECK_CACHE_DIR, "latest.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * 这份记录能否证明「<sha> 上本地 pnpm check 全绿」。返回 null = 能；否则返回不能的理由（给人看）。
 * 判据：同一份代码树（优先比 tree，其次比短 sha 前缀）、整份清单（不是 --only 挑的子集）、没有红 job。
 * 传了 targetTree 时：tree 相等即放行——先跑 check 再 commit 不再作废（tree 含未提交的已跟踪改动）。
 * 省掉的 job（affected / 按路径）算数：那是 check 的正常口径，CI 照跑。
 */
export function judgeCheckRecord(record, sha, targetTree) {
  if (!record) return "没有 pnpm check 的结果记录（先在这个 worktree 跑一遍 pnpm check）";
  const sameTree = Boolean(targetTree) && record.tree === targetTree;
  if (!sameTree) {
    if (!record.sha?.startsWith(sha))
      return `最近一轮 pnpm check 跑在 ${record.sha?.slice(0, 10)}，不是 ${sha}（在 ${sha} 上重跑）`;
    if (record.dirty)
      return "最近一轮 pnpm check 跑时工作区有未提交改动，结果不代表这个提交（提交后重跑）";
  }
  if (record.only)
    return `最近一轮 pnpm check 只跑了 --only ${record.only.join(",")}，合入闸要整份清单（不带 --only 重跑）`;
  const red = record.jobs.filter((j) => j.status === "red").map((j) => j.name);
  if (red.length > 0) return `最近一轮 pnpm check 有红 job：${red.join(", ")}`;
  return null;
}

function selfTest() {
  const failures = [];
  const expect = (label, ok) => {
    if (!ok) failures.push(label);
  };
  const base = {
    sha: "2d6f8524d8aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    tree: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    dirty: false,
    only: null,
    full: false,
    finishedAt: "2026-11-21T00:00:00.000Z",
    jobs: [
      { name: "gates", status: "green" },
      { name: "build", status: "skipped" },
    ],
  };
  expect("全绿 + 短 sha → 放行", judgeCheckRecord(base, "2d6f8524d8") === null);
  expect("省掉的 job 不挡", judgeCheckRecord(base, base.sha) === null);
  expect("没记录 → 拦", judgeCheckRecord(null, "2d6f8524d8") !== null);
  expect("别的提交 → 拦", judgeCheckRecord(base, "e321e2084c") !== null);
  expect("工作区脏 → 拦", judgeCheckRecord({ ...base, dirty: true }, "2d6f8524d8") !== null);
  expect(
    "tree 相等时：先跑 check 再 commit 也放行（dirty + sha 不同都不挡）",
    judgeCheckRecord({ ...base, sha: "9999999999", dirty: true }, "2d6f8524d8", base.tree) === null,
  );
  expect(
    "tree 不等时回退按 sha 判",
    judgeCheckRecord(base, "2d6f8524d8", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb") === null,
  );
  expect(
    "tree 不等且 sha 也不同 → 拦",
    judgeCheckRecord(base, "e321e2084c", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb") !== null,
  );
  expect("--only 子集 → 拦", judgeCheckRecord({ ...base, only: ["gates"] }, "2d6f8524d8") !== null);
  expect(
    "有红 job → 拦",
    judgeCheckRecord(
      { ...base, jobs: [...base.jobs, { name: "fixtures", status: "red" }] },
      "2d6f8524d8",
    ) !== null,
  );
  const record = toCheckRecord({
    sha: "abc",
    dirty: false,
    only: [],
    full: true,
    finishedAt: "t",
    results: [
      { name: "a", skipped: "x", failedStep: null },
      { name: "b", skipped: undefined, failedStep: "step" },
      { name: "c", skipped: undefined, failedStep: null },
    ],
  });
  expect("空 --only 记成 null", record.only === null);
  expect(
    "skipped / red / green 映射",
    record.jobs.map((j) => j.status).join() === "skipped,red,green",
  );

  if (failures.length > 0) {
    console.error(`✗ check-record --self-test：${failures.length} 条不符`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("✓ check-record --self-test：全符");
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes("--self-test"))
  selfTest();
