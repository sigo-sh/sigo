import { startCompanion, type Companion } from "@sigo/companion/daemon";
import { describeCompanionHolder } from "@sigo/environment/contract";

import { companionConfigSchema, type CompanionReport } from "./companion-protocol.ts";

// 开发入口的 Companion 子进程（由 companion-supervisor.ts 以 `--import source-hooks.ts` fork）。
// 等父进程经 IPC 发来配置后启动 Companion，就绪后回报端口与带一次性 token 的本机工作台地址；
// 收到 SIGTERM 或父进程断开时停止并退出。源码有变化时父进程整个重起本进程。

function report(message: CompanionReport) {
  process.send?.(message);
}

let companion: Companion | undefined;
let stopping = false;

function stop() {
  if (stopping) return;
  stopping = true;
  // 与 `sigo start` 一样：stop() 收尾后直接退出，残留的连接不让进程挂着。
  void (companion?.stop() ?? Promise.resolve()).then(() => process.exit());
}

process.once("SIGTERM", stop);
// 终端里按 Ctrl+C 时整个进程组都收到 SIGINT：交给父进程按顺序收尾（它发 SIGTERM），这里不抢先退出；
// 父进程没了时 IPC 断开，同样停止。
process.on("SIGINT", () => undefined);
process.once("disconnect", stop);

process.once("message", (raw: unknown) => {
  const config = companionConfigSchema.parse(raw);
  void startCompanion({
    host: "cli",
    stateDirectory: config.stateDirectory,
    coreSockets: [config.coreSocket],
    port: config.port,
    pageOrigins: config.pageOrigins,
    localSecret: config.localSecret,
    webAssets: config.webAssets,
  }).then(
    (result) => {
      if (result.kind === "already_running") {
        report({
          kind: "already_running",
          detail: describeCompanionHolder(result.holder).detail,
        });
        process.exit(1);
      }
      companion = result.companion;
      if (stopping) return stop();
      report({
        kind: "ready",
        port: companion.port,
        localWorkbenchUrl: companion.localWorkbenchUrl().href,
      });
    },
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
});
