import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";

import { z } from "zod";

import { repositoryRoot } from "./workspace-sources.ts";

// 开发用 core（SIGO-161）。四种来源：
// - 日常 core（默认）：herdr-core 的 default 会话，开发时直接看真实终端数据；开发入口不起也不停它。
//   布局与 Space 会写进日常 core，分支代码写坏布局会影响日常使用；agent 在 worktree 里跑用 `--dev-core`。
// - 共享开发 core（`--dev-core`）：固定会话名 `sigo-dev`，socket 与状态都在 `~/.sigo-dev`（`SIGO_DEV_HOME` 可改）下，
//   与日常 core 隔离。第一个 `pnpm dev` 起它，之后的实例直接连；它不属于任何 worktree，只有 `pnpm dev:core stop` 停。
// - `--isolated`：本实例经 `tooling/accept/isolated-core.sh` 起一次性隔离 core（与验收同一种隔离），本实例进程退出后删掉。
// - `--core <socket>`：显式连指定 core，开发入口不起也不停它。

const run = promisify(execFile);

/** 共享开发 core 的会话名。 */
export const DEV_CORE_SESSION = "sigo-dev";

/** 日常 core 的 socket：herdr-core 状态目录下的 `default/default.sock`。不读继承来的 HC_SOCKET。 */
export function dailyCoreSocket(env: NodeJS.ProcessEnv = process.env): string {
  const stateHome = env["XDG_STATE_HOME"];
  const state =
    stateHome && isAbsolute(stateHome)
      ? stateHome
      : join(env["HOME"] || homedir(), ".local", "state");
  return join(state, "herdr-core", "default", "default.sock");
}

/** 开发入口的共享目录：共享开发 core 与实例登记。 */
export interface DevHome {
  root: string;
  /** 共享开发 core 的 socket。 */
  socket: string;
  /** 运行中实例的登记目录。 */
  instances: string;
}

export function devHome(env: NodeJS.ProcessEnv = process.env): DevHome {
  const configured = env["SIGO_DEV_HOME"];
  if (configured && !isAbsolute(configured))
    throw new Error("SIGO_DEV_HOME must be an absolute path.");
  const root = configured || join(env["HOME"] || homedir(), ".sigo-dev");
  return {
    root,
    socket: join(root, "herdr-core", `${DEV_CORE_SESSION}.sock`),
    instances: join(root, "instances"),
  };
}

/**
 * 从外层终端（herdr 终端、日常 shell）继承、会把 hc 或 Companion 引到别处的变量。
 * 开发入口起的进程一律先清掉，再显式指定要连的 core。
 */
const INHERITED_CORE_VARIABLES = [
  "HC_SOCKET",
  "HC_SESSION",
  "HC_TERMINAL_SOCKET",
  "HC_TERMINAL_ID",
  "HC_SCOPE",
  "SIGO_CORE_SOCKETS",
  "SIGO_RELAY_ORIGIN",
  "SIGO_WEB_ORIGIN",
  "SIGO_STATE_DIR",
] as const;

export function scrubCoreEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const scrubbed = { ...env };
  for (const name of INHERITED_CORE_VARIABLES) delete scrubbed[name];
  return scrubbed;
}

/**
 * 对共享开发 core 执行 hc 用的环境：显式 socket 与会话名，core 的状态与运行目录放在开发目录下。
 * HOME 和 hc 配置沿用用户自己的，开发 core 里的 shell 与日常一样好用。
 */
export function sharedCoreEnvironment(
  home: DevHome,
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  return {
    ...scrubCoreEnvironment(env),
    HC_SESSION: DEV_CORE_SESSION,
    HC_SOCKET: home.socket,
    XDG_RUNTIME_DIR: home.root,
    XDG_STATE_HOME: home.root,
  };
}

/** socket 上此刻有没有 core 在听。只连一下，不发命令：`hc server status` 会顺手把 core 拉起来。 */
export function coreListening(socket: string): Promise<boolean> {
  if (!existsSync(socket)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const probe = connect(socket);
    probe.once("connect", () => {
      probe.destroy();
      resolve(true);
    });
    probe.once("error", () => resolve(false));
  });
}

/** 共享开发 core 没在跑就起它；返回这次是不是新起的。 */
export async function ensureSharedCore(home: DevHome): Promise<boolean> {
  if (await coreListening(home.socket)) return false;
  mkdirSync(join(home.root, "herdr-core"), { recursive: true, mode: 0o700 });
  // hc 自己脱离进程组常驻：本实例 Ctrl+C 不会带走它。
  await run("hc", ["server", "start", "--json"], { env: sharedCoreEnvironment(home) });
  if (!(await coreListening(home.socket)))
    throw new Error(`Shared dev core failed to start: ${home.socket}`);
  return true;
}

/** 停止共享开发 core；没在跑时返回 false。 */
export async function stopSharedCore(home: DevHome): Promise<boolean> {
  if (!(await coreListening(home.socket))) return false;
  await run("hc", ["server", "stop", "--json"], { env: sharedCoreEnvironment(home) });
  return true;
}

/** 共享开发 core 的进程与版本（只在已经在跑时查，不会顺手拉起）。 */
export async function sharedCoreStatus(
  home: DevHome,
): Promise<{ pid: number; version: string } | undefined> {
  if (!(await coreListening(home.socket))) return undefined;
  const { stdout } = await run("hc", ["server", "status", "--json"], {
    env: sharedCoreEnvironment(home),
  });
  return readServerStatus(stdout);
}

/** `hc server status --json` 里开发入口用到的两项；其余字段忽略。 */
const serverStatusSchema = z.object({ pid: z.number().int().positive(), version: z.string() });

/** 解析 `hc server status --json` 的输出（外部输入）：不是 JSON 或缺 pid / 版本时为 undefined。 */
export function readServerStatus(stdout: string): { pid: number; version: string } | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const status = serverStatusSchema.safeParse(raw);
  return status.success ? { pid: status.data.pid, version: status.data.version } : undefined;
}

const ISOLATED_CORE_SCRIPT = join(repositoryRoot, "tooling/accept/isolated-core.sh");

/**
 * `--isolated`：起一次性隔离 core，返回它的 ROOT 与 socket；同时挂一个脱离进程组的看守，
 * 等 `owner` 进程退出后执行 `isolated-core.sh down`。不在本进程的退出处理里清：`pnpm dev` 被 Ctrl+C 时
 * pnpm 会直接结束子进程，来不及跑完异步清理；强杀时也一样能清掉。
 */
export async function startIsolatedCore(
  owner: number = process.pid,
): Promise<{ root: string; socket: string }> {
  const env = scrubCoreEnvironment(process.env);
  const { stdout } = await run("bash", [ISOLATED_CORE_SCRIPT, "up"], { cwd: repositoryRoot, env });
  const root = stdout.trim();
  const socket = /^export HC_SOCKET="(.+)"$/m.exec(readFileSync(join(root, "env.sh"), "utf8"))?.[1];
  if (!socket) throw new Error(`HC_SOCKET not found in isolated core env.sh: ${root}`);
  const watchdog = spawn(
    "bash",
    [
      "-c",
      'while kill -0 "$1" 2>/dev/null; do sleep 0.5; done; exec bash "$2" down "$3"',
      "sigo-dev-isolated-core",
      String(owner),
      ISOLATED_CORE_SCRIPT,
      root,
    ],
    { cwd: repositoryRoot, env, detached: true, stdio: "ignore" },
  );
  watchdog.unref();
  return { root, socket };
}
