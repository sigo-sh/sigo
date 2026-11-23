#!/usr/bin/env node
// 流水线状态文件：<git-dir>/ticket-pipeline/<PARENT>.json（每个 worktree 一份，永不入库）。
// 编排者每步先读后写；会话被压缩后靠它续跑。
//
//   state.mjs plan <PARENT>                 从 tracker（tracker.mjs，按票号前缀选 Multica / Linear）拉子票，
//                                           按 blocked-by（Linear）/ stage（Multica）排序，写状态文件
//                                           （已存在则保留编排者写的字段；首次运行记下 base = 当前 HEAD，供统一 review 用）
//   state.mjs show <PARENT>                 打印表格
//   state.mjs set  <PARENT> <ID> k=v ...    改字段（只收 status / model / pane / agent / commit / note）
//   state.mjs next <PARENT>                 先同步 tracker 状态，再给出下一张可开工的票：
//                                           退出 0 = 打印该票；1 = 有票在 running 或剩下的都卡在前置；3 = 全部完成
//   state.mjs refresh-commits <PARENT> [ref]  合 develop 推送后跑：按票号标题在 ref（默认 origin/develop）上重查
//                                           每张 done 票的提交号写回（rebase 后旧 sha 过期）；有 done 票在 ref 上找不到提交 → 退出 1
//
// status：pending → running → done；另有 skip（流水线外 / 归人）、design（设计稿票，停下交给人）、blocked（暂停问人）
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { ticketCommits } from "./commits.mjs";
import { nextReport, planTickets, refreshCommits } from "./pipeline.mjs";
import { trackerFor } from "./tracker.mjs";

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: "utf8", ...opts }).trim();

function stateFile(parent) {
  const gitDir = path.resolve(sh("git", ["rev-parse", "--git-dir"]));
  return path.join(gitDir, "ticket-pipeline", `${parent}.json`);
}

function load(parent) {
  const file = stateFile(parent);
  if (!fs.existsSync(file))
    throw new Error(
      `这个 worktree（${sh("git", ["rev-parse", "--show-toplevel"])}）没有 ${parent} 的状态文件：` +
        `cd 到实现 worktree 再跑；还没排过就先 state.mjs plan ${parent}`,
    );
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function save(state) {
  const file = stateFile(state.parent);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`);
  return file;
}

/** 流水线外的阻塞票：只看代码是否已进当前分支。 */
function inBranch(id) {
  return ticketCommits(id).length > 0;
}

function merge(parent, previous) {
  const parentData = trackerFor(parent).fetchParent(parent);
  const tickets = planTickets(parentData, previous);
  return {
    parent,
    title: parentData.title,
    worktree: sh("git", ["rev-parse", "--show-toplevel"]),
    base: previous?.base ?? sh("git", ["rev-parse", "HEAD"]),
    tickets,
  };
}

function plan(parent) {
  const file = stateFile(parent);
  const previous = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  const saved = save(merge(parent, previous));
  show(parent);
  process.stdout.write(`\n状态文件：${saved}\n`);
}

function show(parent) {
  const state = load(parent);
  process.stdout.write(
    `${state.parent} ${state.title}\nbase ${state.base ?? "?"}\nworktree ${state.worktree}\n`,
  );
  for (const [index, ticket] of state.tickets.entries()) {
    const external = ticket.blockers.filter(
      (id) => !state.tickets.some((other) => other.id === id),
    );
    const extra = external.length > 0 ? `  外部前置 ${external.join(",")}` : "";
    const cells = [
      String(index + 1).padStart(2),
      (ticket.stage != null ? `s${ticket.stage}` : "-").padEnd(3),
      ticket.id.padEnd(11),
      ticket.status.padEnd(8),
      (ticket.model ?? "-").padEnd(6),
      (ticket.commit ?? "").slice(0, 9).padEnd(9),
      ticket.title,
    ];
    process.stdout.write(`${cells.join("  ")}${extra}${ticket.note ? `  ⟨${ticket.note}⟩` : ""}\n`);
  }
}

const SETTABLE = new Set(["status", "model", "pane", "agent", "commit", "note"]);
const STATUSES = new Set(["pending", "running", "done", "skip", "design", "blocked"]);

function set(parent, id, pairs) {
  const state = load(parent);
  const ticket = state.tickets.find((entry) => entry.id === id);
  if (ticket === undefined) throw new Error(`${id} 不在 ${parent} 的子票里`);
  for (const pair of pairs) {
    const at = pair.indexOf("=");
    if (at <= 0) throw new Error(`参数要写成 key=value：${pair}`);
    if (!SETTABLE.has(pair.slice(0, at)))
      throw new Error(`不能改 ${pair.slice(0, at)}，只收 ${[...SETTABLE].join(" / ")}`);
    const key = pair.slice(0, at);
    const value = pair.slice(at + 1);
    if (key === "status" && !STATUSES.has(value))
      throw new Error(`status 只能是 ${[...STATUSES].join(" / ")}`);
    if (key === "model" && !["flash", "sonnet", "opus", "", "null"].includes(value))
      throw new Error("model 只能是 flash / sonnet / opus");
    ticket[key] = value === "" || value === "null" ? null : value;
  }
  save(state);
}

function next(parent) {
  // tracker 是生命周期的权威：大佬做完的设计稿票、手动关掉的票，在这里同步进来
  const state = merge(parent, load(parent));
  save(state);
  const report = nextReport(state.tickets, inBranch);
  process.stdout.write(report.text);
  if (report.exitCode !== 0) process.exit(report.exitCode);
}

/** 旧 sha 在本地还解析得到就取它的标题（rebase 前的对象通常还在），供 refreshCommits 认回同一条提交。 */
function subjectOf(sha) {
  try {
    return sh("git", ["log", "-1", "--format=%s", sha], { stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return undefined;
  }
}

function refresh(parent, ref = "origin/develop") {
  const state = load(parent);
  const log = sh("git", ["log", "--no-merges", "--format=%h%x09%H%x09%s", ref], {
    maxBuffer: 256 * 1024 * 1024,
  });
  const subjects = new Map();
  for (const ticket of state.tickets)
    if (ticket.status === "done" && ticket.commit) {
      const subject = subjectOf(ticket.commit);
      if (subject !== undefined) subjects.set(ticket.commit, subject);
    }
  const result = refreshCommits(state.tickets, log, subjects);
  state.tickets = result.tickets;
  save(state);
  process.stdout.write(`按 ${ref} 刷新提交号：\n${result.lines.join("\n")}\n`);
  if (result.missing.length > 0) process.exit(1);
}

const [command, parent, id, ...rest] = process.argv.slice(2);
try {
  if (command === "plan" && parent) plan(parent);
  else if (command === "show" && parent) show(parent);
  else if (command === "set" && parent && id) set(parent, id, rest);
  else if (command === "next" && parent) next(parent);
  else if (command === "refresh-commits" && parent) refresh(parent, id);
  else {
    process.stderr.write(
      "用法：state.mjs plan|show|next <PARENT> | set <PARENT> <ID> k=v ... | refresh-commits <PARENT> [ref]\n",
    );
    process.exit(2);
  }
} catch (error) {
  process.stderr.write(`state.mjs：${error.message}\n`);
  process.exit(2);
}
