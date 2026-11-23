import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { app } from "electron";

import { parseShellState, type ShellState } from "./shellState";

const filePath = () => join(app.getPath("userData"), "shell-state.json");

export function loadShellState(): ShellState {
  try {
    return parseShellState(JSON.parse(readFileSync(filePath(), "utf8")));
  } catch {
    return {};
  }
}

/** 先写临时文件再 rename：写到一半崩溃不会留下半截 JSON。 */
export function saveShellState(state: ShellState): void {
  const target = filePath();
  const temp = `${target}.tmp`;
  try {
    writeFileSync(temp, JSON.stringify(state));
    renameSync(temp, target);
  } catch (error) {
    console.error("[desktop] 写 shell-state 失败", error);
  }
}
