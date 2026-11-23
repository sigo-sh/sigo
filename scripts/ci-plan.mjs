#!/usr/bin/env node
// ci-plan.mjs — CI 的 affected 判定（ADR-0308 §4 / §8，SIGLA-2503）。
//
//   node scripts/ci-plan.mjs base      → 写 GITHUB_OUTPUT：base=<sha 或空>、doctor-base=<sha>
//
// 基准口径：
//   - pull_request：HEAD 与目标分支的 merge-base（只验 PR 自己的增量）。
//   - push develop / main：上一个 ci-ok 绿、且在 HEAD 历史上的提交（ci.yml 的 run conclusion=success
//     ⇔ ci-ok 绿：ci-ok 只在整条 run 被取消时跳过）。连推时被 concurrency 取消、或红掉的提交，
//     其增量会累积进下一次的 affected，不会漏测。
//   - 找不到（首跑 / force-push / 其他事件）→ base 为空 = 全量。宁可多跑，不许漏。
// react-doctor 不能全量（存量 error 会恒红，ADR-0020 的老坑），base 为空时退到 HEAD^（只看最新一个提交）。
//
// 纯函数 pickBase / needsMobileExport 的红绿环：scripts/ci-plan-fixtures.mjs。
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { writeOutput } from "./ci-io.mjs";

/**
 * 选 affected 基准。返回 { base: sha | null, reason }，null = 全量。
 * @param {{ event: string, head: string, mergeBase: string | null, greenShas: string[], isAncestor: (sha: string) => boolean }} input
 */
export function pickBase({ event, head, mergeBase, greenShas, isAncestor }) {
  if (event === "pull_request") {
    return mergeBase
      ? { base: mergeBase, reason: "PR：与目标分支的 merge-base" }
      : { base: null, reason: "PR：merge-base 算不出，全量" };
  }
  if (event === "push") {
    const green = greenShas.find((sha) => sha !== head && isAncestor(sha));
    return green
      ? { base: green, reason: "push：上一个 ci-ok 绿的提交" }
      : { base: null, reason: "push：历史上没有可用的绿提交，全量" };
  }
  return { base: null, reason: `${event}：非 PR / push 事件，全量` };
}

/**
 * affected 包里有 mobile（或 affected 未知 = 全量）才需要 expo export。
 * 只给本地 `pnpm check` 用：本机 mobile 有 .env.local，缓存键与 CI 不同、命中不了远程缓存，先按 affected 省掉
 * 不相关的 export。CI 不判，每轮交给 turbo 缓存（ci.yml build job）。
 */
export function needsMobileExport(affectedPackages) {
  if (affectedPackages === null) return true;
  return affectedPackages.includes("mobile");
}

// ── CLI（IO 段）─────────────────────────────────────────────────────────

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function tryGit(...args) {
  try {
    return git(...args);
  } catch {
    return null;
  }
}

function output(key, value) {
  console.log(`${key}=${value}`);
  writeOutput(key, value);
}

/** 本分支 push 事件里 conclusion=success 的 ci.yml run 的 head_sha，新→旧。 */
async function fetchGreenShas(branch) {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repo || !token) {
    console.error("[ci-plan] 缺 GITHUB_REPOSITORY / GITHUB_TOKEN，查不了绿提交");
    return [];
  }
  const url =
    `https://api.github.com/repos/${repo}/actions/workflows/ci.yml/runs` +
    `?branch=${encodeURIComponent(branch)}&event=push&status=success&per_page=50`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (!res.ok) {
    console.error(`[ci-plan] 查 workflow runs 失败：HTTP ${res.status}`);
    return [];
  }
  const body = await res.json();
  return (body.workflow_runs ?? []).map((run) => run.head_sha);
}

async function cliBase() {
  const event = process.env.GITHUB_EVENT_NAME ?? "";
  const head = git("rev-parse", "HEAD");
  const baseRef = process.env.GITHUB_BASE_REF;
  const mergeBase =
    event === "pull_request" && baseRef ? tryGit("merge-base", "HEAD", `origin/${baseRef}`) : null;
  const greenShas = event === "push" ? await fetchGreenShas(process.env.GITHUB_REF_NAME ?? "") : [];
  const isAncestor = (sha) => tryGit("merge-base", "--is-ancestor", sha, "HEAD") !== null;

  const { base, reason } = pickBase({ event, head, mergeBase, greenShas, isAncestor });
  console.error(`[ci-plan] ${reason}${base ? `：${base}` : ""}`);
  output("base", base ?? "");
  output("doctor-base", base ?? git("rev-parse", "HEAD^"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  if (cmd === "base") await cliBase();
  else {
    console.error("用法：node scripts/ci-plan.mjs base");
    process.exit(2);
  }
}
