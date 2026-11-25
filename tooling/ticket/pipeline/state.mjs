// 流水线状态文件：<git common dir>/ticket-pipeline/<PARENT>.json，所有 worktree 共用，是编排的唯一事实源。
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { commonDir, headSha } from "../git.mjs";
import { reconcile } from "./pipeline.mjs";

/** 状态文件缺失或 set 参数不合法：调用方按用法错处理。 */
export class StateError extends Error {}

export function stateFile(cwd, parent) {
  return join(commonDir(cwd), "ticket-pipeline", `${parent}.json`);
}

export function hasState(cwd, parent) {
  return existsSync(stateFile(cwd, parent));
}

export function loadState(cwd, parent) {
  const file = stateFile(cwd, parent);
  if (!existsSync(file)) throw new StateError(`没有状态文件 ${file}；先跑 pipeline plan`);
  return JSON.parse(readFileSync(file, "utf8"));
}

export function saveState(cwd, parent, state) {
  const file = stateFile(cwd, parent);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
}

export function removeState(cwd, parent) {
  rmSync(stateFile(cwd, parent), { force: true });
}

/** 用 tracker 子票刷新状态；首次规划时以当前 HEAD 为 base。 */
export function refreshState(cwd, tracker, parent, resolved = []) {
  const previous = hasState(cwd, parent) ? loadState(cwd, parent) : null;
  const state = reconcile(previous, tracker.children(parent), {
    parent,
    base: headSha(cwd),
    resolved,
  });
  saveState(cwd, parent, state);
  return state;
}
