import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { HERDR_PROGRAMS } from "../herdr-programs.ts";
import { mergeProgramTables, programResolver, type ProgramResolver } from "../programs.ts";

/** herdr-app 的主目录（同 herdr-app `mods::app_dir`）：`HERDR_APP_HOME`，否则 `$XDG_CONFIG_HOME/herdr-app`。 */
function herdrAppHome(env: NodeJS.ProcessEnv): string {
  if (env.HERDR_APP_HOME) return env.HERDR_APP_HOME;
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "herdr-app");
}

/**
 * 内置程序表叠上用户在 herdr-app 主目录里的 `programs.json`，与 herdr-app 显示同一个程序名。
 * 用户文件不存在、读不了或不是合法 JSON 时只用内置表。
 */
export async function loadProgramResolver(
  env: NodeJS.ProcessEnv = process.env,
): Promise<ProgramResolver> {
  let mine: unknown;
  try {
    mine = JSON.parse(await readFile(join(herdrAppHome(env), "programs.json"), "utf8"));
  } catch {
    // 没有用户表或读不了：herdr-app 同样退回内置表。
    mine = undefined;
  }
  return programResolver(mergeProgramTables(HERDR_PROGRAMS, mine));
}
