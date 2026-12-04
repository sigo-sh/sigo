import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { scrubCoreEnvironment } from "./dev-core.ts";
import { repositoryRoot } from "./workspace-sources.ts";

// `pnpm dev:desktop`（SIGO-168）：在 `pnpm dev` 之上起 Electron。窗口仍是 `sigo-local://workbench/`，页面与
// 静态文件由主进程转给本实例的 Vite（热更新），`/api` 以本机主人身份连本实例已起的 Companion——桌面只做客户端，
// 不托管第二个 Companion（同一状态目录会被单实例锁拒绝）。
// 清理靠看守：`pnpm dev` 被 Ctrl+C 时 pnpm 直接结束 node 子进程，退出钩子来不及跑。

const DESKTOP = join(repositoryRoot, "apps/desktop");
/** 结束桌面窗口时等它正常退出的时间，超时强制结束。 */
const STOP_TIMEOUT_MS = 3_000;

/** apps/desktop 依赖里的 Electron 可执行文件路径（`electron` 包的默认导出就是它）。 */
function electronBinary(): string {
  const binary: unknown = createRequire(join(DESKTOP, "package.json"))("electron");
  if (typeof binary !== "string") throw new Error("Unable to locate the Electron executable.");
  return binary;
}

/**
 * 构建桌面主进程及其依赖的 dist（turbo 缓存命中时不到一秒）。Electron 跑的是产物：preload 必须是 CommonJS，
 * 主进程按产物相对路径找 utility process 与 preload。`@sigo/web` 不构建：开发模式页面来自 Vite。
 */
export function buildDesktop(): void {
  execFileSync(
    "pnpm",
    [
      "exec",
      "turbo",
      "run",
      "build",
      "--filter=@sigo/desktop...",
      "--filter=!@sigo/web",
      "--output-logs=errors-only",
    ],
    { cwd: repositoryRoot, stdio: "inherit" },
  );
}

export interface DevDesktopOptions {
  /** 本实例 Vite 的 origin。 */
  webOrigin: string;
  /** 本实例 Companion 的状态目录（桌面从这里读本机凭据连它）。 */
  stateDirectory: string;
  /** 本实例的 Electron userData：单实例锁与日常 Sigo、其他 worktree 的桌面分开。 */
  userData: string;
  /** 所连 core 的 socket（桌面的连接日志按它显示）。 */
  coreSocket: string;
  /** 看守盯的进程：它退出后结束这个 Electron。 */
  owner?: number;
  /** Electron 自己退出（关掉 App）时回调。 */
  onExit?: (code: number | null) => void;
}

export interface DevDesktop {
  readonly pid: number;
  /** 结束本次起的 Electron；已退出时什么也不做。 */
  stop(): Promise<void>;
}

/** Electron 的环境：清掉继承来的 core / 状态目录变量，再显式指向本实例。 */
export function devDesktopEnvironment(
  options: Pick<DevDesktopOptions, "webOrigin" | "stateDirectory" | "userData" | "coreSocket">,
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const scrubbed = scrubCoreEnvironment(env);
  // 继承到这个变量时 Electron 会当 Node 跑，起不来窗口。
  delete scrubbed["ELECTRON_RUN_AS_NODE"];
  return {
    ...scrubbed,
    HC_SOCKET: options.coreSocket,
    SIGO_STATE_DIR: options.stateDirectory,
    SIGO_DEV_WEB_ORIGIN: options.webOrigin,
    SIGO_DEV_USER_DATA: options.userData,
  };
}

/** 起本实例的桌面窗口，并挂一个脱离进程组的看守：owner 退出后只结束这一个 Electron 进程。 */
export function startDevDesktop(options: DevDesktopOptions): DevDesktop {
  mkdirSync(options.userData, { recursive: true, mode: 0o700 });
  const child: ChildProcess = spawn(electronBinary(), [DESKTOP], {
    cwd: DESKTOP,
    env: devDesktopEnvironment(options),
    stdio: "inherit",
  });
  const pid = child.pid;
  if (pid === undefined) throw new Error("Electron failed to start.");
  let exited = false;
  const exit = new Promise<void>((resolve) =>
    child.once("exit", (code) => {
      exited = true;
      options.onExit?.(code);
      resolve();
    }),
  );
  const watchdog = spawn(
    "bash",
    [
      "-c",
      // Electron 先自己退出时看守也随之结束，不留下盯着旧 pid 的进程。
      // 先 SIGTERM 让它正常退出，3 秒还在就强制结束。
      'while kill -0 "$1" 2>/dev/null && kill -0 "$2" 2>/dev/null; do sleep 0.5; done; kill "$2" 2>/dev/null || exit 0; sleep 3; kill -9 "$2" 2>/dev/null',
      "sigo-dev-desktop",
      String(options.owner ?? process.pid),
      String(pid),
    ],
    { detached: true, stdio: "ignore" },
  );
  watchdog.unref();
  return {
    pid,
    async stop() {
      if (exited) return;
      child.kill("SIGTERM");
      const force = setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT_MS);
      await exit;
      clearTimeout(force);
    },
  };
}
