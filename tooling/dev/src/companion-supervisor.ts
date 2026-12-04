import { fork, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, watch, type FSWatcher } from "node:fs";
import { join, relative } from "node:path";

import {
  companionReportSchema,
  type CompanionConfig,
  type CompanionReport,
} from "./companion-protocol.ts";
import { repositoryRoot } from "./workspace-sources.ts";

// 开发入口的 Companion：子进程直接跑源码；Companion 或 contexts / packages 的源码一变就整个重起，
// 端口与本机凭据沿用第一次的，页面的 cookie 和 Vite 代理都不用变，前端按断线重连回到原终端。

const CHILD = join(import.meta.dirname, "companion-child.ts");
const HOOKS = join(import.meta.dirname, "source-hooks.ts");
const RESTART_DEBOUNCE_MS = 150;
const STOP_TIMEOUT_MS = 5_000;

export type CompanionReady = Extract<CompanionReport, { kind: "ready" }>;

/** 改了会影响 Companion 的源码目录：Companion 自己，以及全部 contexts / packages 的 src。 */
function watchedDirectories(root: string): string[] {
  const directories = [join(root, "apps/companion/src")];
  for (const tier of ["contexts", "packages"])
    for (const name of readdirSync(join(root, tier))) {
      const source = join(root, tier, name, "src");
      if (existsSync(source)) directories.push(source);
    }
  return directories;
}

function isRuntimeSource(file: string): boolean {
  return /\.tsx?$/.test(file) && !/\.(test|spec)\.tsx?$/.test(file);
}

export class DevCompanion {
  readonly #config: CompanionConfig;
  #child: ChildProcess | undefined;
  #watchers: FSWatcher[] = [];
  #timer: NodeJS.Timeout | undefined;
  #stopped = false;
  #restarting: Promise<void> | undefined;

  constructor(config: CompanionConfig) {
    this.#config = { ...config };
  }

  /** 第一次启动；就绪后开始监视源码。 */
  async start(): Promise<CompanionReady> {
    const ready = await this.#spawn();
    this.#config.port = ready.port;
    for (const directory of watchedDirectories(repositoryRoot))
      this.#watchers.push(
        watch(directory, { recursive: true }, (_event, file) => {
          if (file && isRuntimeSource(file)) this.#schedule(join(directory, file));
        }),
      );
    return ready;
  }

  #schedule(file: string) {
    if (this.#stopped) return;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      console.log(`[dev] ${relative(repositoryRoot, file)} changed; restarting Companion…`);
      void this.restart();
    }, RESTART_DEBOUNCE_MS);
  }

  /** 停掉当前子进程再按同一份配置起一个新的；起不来时打印原因，等下一次改动。 */
  restart(): Promise<void> {
    this.#restarting ??= (async () => {
      await this.#kill();
      if (this.#stopped) return;
      try {
        await this.#spawn();
        console.log("[dev] Companion restarted; the page will reconnect automatically.");
      } catch (error: unknown) {
        console.error(
          `[dev] Companion failed to start: ${String(error)}. It will retry after the next save.`,
        );
      }
    })().finally(() => {
      this.#restarting = undefined;
    });
    return this.#restarting;
  }

  #spawn(): Promise<CompanionReady> {
    const child = fork(CHILD, [], {
      execArgv: ["--import", HOOKS],
      stdio: ["inherit", "inherit", "inherit", "ipc"],
    });
    this.#child = child;
    return new Promise((resolve, reject) => {
      child.once("message", (raw: unknown) => {
        const report = companionReportSchema.parse(raw);
        if (report.kind === "ready") resolve(report);
        else
          reject(
            new Error(`Companion is already running for this state directory: ${report.detail}`),
          );
      });
      child.once("exit", (code, signal) => {
        if (this.#child === child) this.#child = undefined;
        reject(new Error(`Companion child process exited (${signal ?? code})`));
        if (!this.#stopped && !this.#restarting)
          console.error(
            "[dev] Companion exited unexpectedly; it will restart automatically on the next source change.",
          );
      });
      child.send(this.#config);
    });
  }

  async #kill() {
    const child = this.#child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT_MS);
    await exited;
    clearTimeout(timer);
  }

  /** 停止监视并停掉子进程。 */
  async stop(): Promise<void> {
    this.#stopped = true;
    clearTimeout(this.#timer);
    for (const watcher of this.#watchers.splice(0)) watcher.close();
    await this.#restarting;
    await this.#kill();
  }
}
