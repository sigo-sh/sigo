// Pipeline state file: `<git common dir>/ticket-pipeline/<PARENT>.json`, shared across all worktrees.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { commonDir, headSha } from "../git.mjs";
import { reconcile } from "./pipeline.mjs";

/** Missing state file or invalid `set` arguments: treated as usage error by the CLI. */
export class StateError extends Error {}

export function stateFile(cwd, parent) {
  return join(commonDir(cwd), "ticket-pipeline", `${parent}.json`);
}

export function hasState(cwd, parent) {
  return existsSync(stateFile(cwd, parent));
}

export function loadState(cwd, parent) {
  const file = stateFile(cwd, parent);
  if (!existsSync(file))
    throw new StateError(`Missing state file ${file}; run pipeline plan first`);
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

/** Refreshes local state from tracker child tickets; records current HEAD as base on first plan. */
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
