#!/usr/bin/env node
// 流水线状态 CLI。状态文件是唯一事实源，放在 git common dir 下，所有 worktree 共用：
//   <git common dir>/ticket-pipeline/<PARENT>.json
//
//   node state.mjs plan  <PARENT> [--resolved SIGO-N]...  从 tracker 规划并建立/刷新状态
//   node state.mjs show  <PARENT>                          打印状态表
//   node state.mjs next  <PARENT>                          刷新 tracker 后列出各线下一张可开工的票
//   node state.mjs set   <PARENT> <ID> key=value...        写 status/line/model/session/commit/note
//   node state.mjs ready <PARENT> <ID>                     前置已放行退出 0，否则 1（排队会话轮询用）
//
// 只读 tracker；tracker 写操作由编排者或子会话按 docs/agents/multica.md 执行。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";

import { applySet, isReleased, pickNext, reconcile, renderTable } from "./pipeline.mjs";
import { readChildren } from "./tracker.mjs";

const USAGE =
  "用法: node state.mjs <plan|show|next|set|ready> <PARENT> [...]\n" +
  "  plan <PARENT> [--resolved SIGO-N]...\n  show <PARENT>\n  next <PARENT>\n" +
  "  set <PARENT> <ID> key=value...\n  ready <PARENT> <ID>\n";

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

export function stateFile(parent) {
  return join(resolve(git(["rev-parse", "--git-common-dir"])), "ticket-pipeline", `${parent}.json`);
}

function load(file) {
  if (!existsSync(file)) throw new Error(`没有状态文件 ${file}；先跑 plan`);
  return JSON.parse(readFileSync(file, "utf8"));
}

function save(file, state) {
  mkdirSync(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(temp, file);
}

function refresh(parent, file, resolved = []) {
  const previous = existsSync(file) ? load(file) : null;
  const state = reconcile(previous, readChildren(parent), {
    parent,
    base: git(["rev-parse", "HEAD"]),
    resolved,
  });
  save(file, state);
  return state;
}

function main(argv) {
  const [command, parent, ...rest] = argv.slice(2);
  if (!command || !parent) {
    process.stderr.write(USAGE);
    return 2;
  }
  const file = stateFile(parent);

  if (command === "plan") {
    const resolved = [];
    for (let index = 0; index < rest.length; index += 2) {
      if (rest[index] !== "--resolved" || !rest[index + 1])
        throw new Error(`未知参数：${rest[index]}`);
      resolved.push(rest[index + 1]);
    }
    process.stdout.write(renderTable(refresh(parent, file, resolved), file));
    return 0;
  }
  if (command === "show") {
    process.stdout.write(renderTable(load(file), file));
    return 0;
  }
  if (command === "next") {
    const { picks, waiting, finished } = pickNext(refresh(parent, file));
    if (finished) {
      process.stdout.write("全部完成\n");
      return 0;
    }
    for (const ticket of picks) {
      process.stdout.write(`next ${ticket.id} line=${ticket.line} model=${ticket.model}\n`);
    }
    for (const reason of waiting) process.stdout.write(`wait ${reason}\n`);
    return picks.length > 0 ? 0 : 1;
  }
  if (command === "set") {
    const [id, ...pairs] = rest;
    if (!id || pairs.length === 0) throw new Error("用法: set <PARENT> <ID> key=value...");
    save(file, applySet(load(file), id, pairs));
    process.stdout.write(`${id}: ${pairs.join(" ")}\n`);
    return 0;
  }
  if (command === "ready") {
    const [id] = rest;
    if (!id) throw new Error("用法: ready <PARENT> <ID>");
    return isReleased(load(file), id) ? 0 : 1;
  }
  process.stderr.write(USAGE);
  return 2;
}

if (process.argv[1]?.endsWith("state.mjs")) {
  try {
    process.exitCode = main(process.argv);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 2;
  }
}
