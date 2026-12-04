import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { basename, join } from "node:path";

import { loadEnvironmentId } from "@sigo/environment/server";

import { DEV_USAGE, DevUsageError, parseDevArguments, type CoreChoice } from "./arguments.ts";
import { DevCompanion } from "./companion-supervisor.ts";
import {
  coreListening,
  dailyCoreSocket,
  devHome,
  ensureSharedCore,
  startIsolatedCore,
  type DevHome,
} from "./dev-core.ts";
import { buildDesktop, startDevDesktop } from "./dev-desktop.ts";
import { registerInstance } from "./instances.ts";
import { startViteDev } from "./vite-dev.ts";
import { repositoryRoot } from "./workspace-sources.ts";

// `pnpm dev`（SIGO-161）：连上 core（默认日常 core），起本 worktree 的 Companion（源码改动自动重启）和 Vite（热更新），
// 以本机主人身份打开浏览器。Ctrl+C 只清理本实例起的东西；日常 core 与共享开发 core 都不停。

/** 在回环地址上试听一下端口；能听就关掉并返回实际端口，被占用时返回 undefined。 */
function tryPort(port: number): Promise<number | undefined> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(undefined));
    probe.listen(port, "127.0.0.1", () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === "object" && address ? address.port : undefined));
    });
  });
}

/** 第一个可用的回环端口，从 preferred 往上找；都占满时由系统分配。 */
async function freePort(preferred: number): Promise<number> {
  for (let port = preferred; port < preferred + 100; port++) {
    const free = await tryPort(port);
    if (free) return free;
  }
  const any = await tryPort(0);
  if (!any) throw new Error("Unable to find a free port.");
  return any;
}

function currentBranch(): string {
  try {
    return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: repositoryRoot,
      encoding: "utf8",
    }).trim();
  } catch {
    // 不是 git 检出：不影响开发入口。
    return "unknown";
  }
}

function openInBrowser(url: string): void {
  const [command, ...args] = process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
  if (!command) return;
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => undefined);
  child.unref();
}

interface ConnectedCore {
  kind: CoreChoice["kind"];
  socket: string;
  label: string;
}

async function connectCore(choice: CoreChoice, home: DevHome): Promise<ConnectedCore> {
  switch (choice.kind) {
    case "daily": {
      const socket = dailyCoreSocket();
      if (!(await coreListening(socket)))
        throw new DevUsageError(
          `Daily core is not running: ${socket}\nStart herdr first, or pass --dev-core to use the shared dev core.`,
        );
      return { kind: "daily", socket, label: "daily core (real data, left running on exit)" };
    }
    case "shared": {
      const started = await ensureSharedCore(home);
      return {
        kind: "shared",
        socket: home.socket,
        label: `shared dev core (${started ? "started" : "already running"})`,
      };
    }
    case "isolated": {
      const isolated = await startIsolatedCore();
      return {
        kind: "isolated",
        socket: isolated.socket,
        // Watchdog attached by startIsolatedCore stops and deletes this core when the process exits.
        label: "isolated core for this instance (removed on exit)",
      };
    }
    case "explicit":
      if (!existsSync(choice.socket))
        throw new DevUsageError(`Core socket does not exist: ${choice.socket}`);
      return {
        kind: "explicit",
        socket: choice.socket,
        label: "explicit core (left running on exit)",
      };
  }
}

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseDevArguments(process.argv.slice(2));
  } catch (error: unknown) {
    if (!(error instanceof DevUsageError)) throw error;
    console.error(`${error.message}\n\n${DEV_USAGE}`);
    return 2;
  }
  const home = devHome();
  const instance = basename(repositoryRoot);
  const branch = currentBranch();
  // 状态目录在 worktree 内（`.scratch/` 已 gitignore）：Access、Inbox 标记、本机凭据各实例独立。
  const stateDirectory = join(repositoryRoot, ".scratch/dev/state");
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });

  // 桌面跑的是主进程产物：先构建（turbo 缓存命中时很快），失败就不往下起服务。
  if (parsed.desktop) buildDesktop();
  const core = await connectCore(parsed.core, home);
  const cleanups: (() => Promise<void> | void)[] = [];
  let cleaning: Promise<void> | undefined;
  const cleanup = () =>
    (cleaning ??= (async () => {
      for (const step of cleanups.toReversed()) {
        try {
          await step();
        } catch (error: unknown) {
          console.error(error);
        }
      }
    })());
  const exitAfterCleanup = () => void cleanup().then(() => process.exit(0));
  process.once("SIGINT", exitAfterCleanup);
  process.once("SIGTERM", exitAfterCleanup);
  process.once("SIGHUP", exitAfterCleanup);

  try {
    const vitePort = await freePort(5173);
    const pageOrigins = [`http://127.0.0.1:${vitePort}`, `http://localhost:${vitePort}`];
    const companion = new DevCompanion({
      stateDirectory,
      coreSocket: core.socket,
      port: 0,
      pageOrigins,
      localSecret: randomBytes(32).toString("base64url"),
      webAssets: join(repositoryRoot, "apps/web/dist"),
    });
    cleanups.push(() => companion.stop());
    const ready = await companion.start();
    const companionOrigin = `http://127.0.0.1:${ready.port}`;

    const vite = await startViteDev({
      port: vitePort,
      companionOrigin,
      environmentId: loadEnvironmentId(stateDirectory),
      instance,
      branch,
    });
    cleanups.push(() => vite.close());

    const page = `http://127.0.0.1:${vitePort}/`;
    // 桌面窗口：客户端连本实例的 Companion，页面取自本实例的 Vite；关掉 App 不影响浏览器与开发服务。
    const desktop = parsed.desktop
      ? startDevDesktop({
          webOrigin: `http://127.0.0.1:${vitePort}`,
          stateDirectory,
          userData: join(repositoryRoot, ".scratch/dev/electron"),
          coreSocket: core.socket,
          onExit: (code) => {
            // 本实例收尾时是它自己结束的桌面窗口，不再提示。
            if (!cleaning)
              console.log(
                `Desktop window exited (${code ?? "signal"}); dev server is still running.`,
              );
          },
        })
      : undefined;
    if (desktop) cleanups.push(() => desktop.stop());
    cleanups.push(
      registerInstance(home, {
        pid: process.pid,
        name: instance,
        branch,
        worktree: repositoryRoot,
        page,
        companionPort: ready.port,
        core: { kind: core.kind, socket: core.socket },
        startedAt: Date.now(),
      }),
    );

    // 本机主人：Companion 签的一次性 token 原样带到 Vite 地址上，页面兑换成本实例的 cookie。
    const token = new URL(ready.localWorkbenchUrl).searchParams.get("token") ?? "";
    const entry = new URL(page);
    entry.searchParams.set("token", token);
    console.log(`
Sigo dev instance ${instance} (branch ${branch})
  Page        ${page}
  Core        ${core.label}: ${core.socket}
  Companion   ${companionOrigin} (state dir ${stateDirectory})${desktop ? `\n  Desktop     Electron pid ${desktop.pid} (loads Vite above, uses same Companion)` : ""}
  Local owner ${entry.href} (single-use, valid for 5 min)

Edits under apps/web hot-reload; edits under Companion / contexts / packages restart Companion automatically. Press Ctrl+C to stop this instance.
`);
    if (parsed.open) openInBrowser(entry.href);
    return await new Promise<number>(() => undefined);
  } catch (error: unknown) {
    await cleanup();
    throw error;
  }
}

process.exitCode = await main();
