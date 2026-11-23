#!/usr/bin/env node
// watch.sh 的判定层：每轮采一次观测（tracker 状态 / hc 终端状态 / 屏幕上的后台 shell / 该票提交），
// 交给纯函数 step() 定「出结论」还是「接着等」。轮间状态存在 watch.sh 给的状态文件里。
//
//   watch.mjs tick <ID> <终端> <状态文件>   出结论则打印末行并退出 0；接着等则不打印、退出 1
//
// 末行语义见 watch.sh 文件头。
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ticketCommits } from "./commits.mjs";
import { trackerFor } from "./tracker.mjs";

/** idle 但挂着后台 shell 超过这么久，按停处理（子会话收尾常挂着永不退出的后台 watch）。 */
export const SHELL_IDLE_LIMIT_SEC = 15 * 60;

/**
 * `hc get <终端>` 的 stdout → gone / blocked / working / 其它 agent 状态（idle、done…）。
 * 读不出、终端不存在（`{"error":…}`）、进程已结束（state=finished，status 为 null）都算 gone。
 */
export function classifyTerminal(raw) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return "gone";
  }
  if (!data || typeof data !== "object" || data.error) return "gone";
  if (data.state === "finished") return "gone";
  return data.status?.state || "idle";
}

/** 屏幕上有「N shell(s)」（底栏或 still running 行）= 子会话还挂着后台 shell。 */
export function hasBusyShells(screen) {
  return /[0-9]+ shells?( still running)?\b/.test(screen);
}

/**
 * 一轮判定。obs = { now(秒), trackerCategory, terminal, busyShells, committed }；
 * memo = { pendingStop, shellIdleSince }（上一轮留下的）。
 * 返回 { verdict: 末行 | null, memo }，verdict 为 null 表示接着等。
 */
export function step(obs, memo = {}) {
  const wait = (next) => ({ verdict: null, memo: next });
  // tracker 先 done、会话还在收尾（写证据 / 停栈）时不能提前 audit：等工作态结束。
  if (obs.trackerCategory === "done" && obs.terminal !== "working")
    return { verdict: "done-tracker", memo };
  if (obs.terminal === "gone") return { verdict: "gone", memo };
  if (obs.terminal === "blocked") return { verdict: "blocked", memo };
  if (obs.terminal === "working") return wait({ pendingStop: false, shellIdleSince: null });

  const idle = obs.terminal;
  if (obs.busyShells) {
    const since = memo.shellIdleSince ?? obs.now;
    if (obs.now - since < SHELL_IDLE_LIMIT_SEC)
      return wait({ pendingStop: false, shellIdleSince: since });
    return { verdict: `${obs.committed ? "committed" : "stopped"}-${idle}`, memo };
  }
  if (obs.committed) return { verdict: `committed-${idle}`, memo };
  // 没提交：连续两轮（隔 60s）都停着才算停
  if (memo.pendingStop) return { verdict: `stopped-${idle}`, memo };
  return wait({ pendingStop: true, shellIdleSince: null });
}

// ---------------------------------------------------------------- 采集（有副作用）

function readHc(args) {
  try {
    return execFileSync("hc", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch (error) {
    // hc get 找不到终端时退出非 0，但 stdout 仍是 {"error":…}
    return error.stdout ?? "";
  }
}

function trackerCategory(id) {
  try {
    return trackerFor(id).fetchIssue(id).statusCategory;
  } catch {
    return "unknown"; // tracker 一时读不到不算结论，下一轮再读
  }
}

function hasCommit(id) {
  try {
    return ticketCommits(id).length > 0;
  } catch {
    return false;
  }
}

function observe(id, terminalId) {
  const terminal = classifyTerminal(readHc(["get", terminalId]));
  const idle = terminal !== "gone" && terminal !== "blocked" && terminal !== "working";
  return {
    now: Math.floor(Date.now() / 1000),
    trackerCategory: trackerCategory(id),
    terminal,
    busyShells: idle && hasBusyShells(readHc(["read", terminalId, "--lines", "0"])),
    committed: idle && hasCommit(id),
  };
}

function loadMemo(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return {};
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, id, terminalId, memoFile] = process.argv.slice(2);
  if (command !== "tick" || !id || !terminalId || !memoFile) {
    process.stderr.write("用法：watch.mjs tick <ID> <终端> <状态文件>\n");
    process.exit(2);
  }
  const { verdict, memo } = step(observe(id, terminalId), loadMemo(memoFile));
  writeFileSync(memoFile, JSON.stringify(memo));
  if (verdict) {
    process.stdout.write(`${verdict}\n`);
    process.exit(0);
  }
  process.exit(1);
}
