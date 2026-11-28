import { homedir } from "node:os";
import { join } from "node:path";

import { startCompanion } from "@sigo/companion/daemon";
import { readRelayOrigin } from "@sigo/relay/contract";

import { hostMessageSchema } from "./companion-messages.ts";

// 桌面托管的 Companion：在 Electron utility process 里运行，关窗后继续在线，退出 App 时由主进程要求停止。
// core 每次连接前按「HC_SOCKET → 保存的选择 → 本机扫描」重新取，和桌面工作台同一个来源。
// 设备管理与「添加手机」的 ticket 由工作台窗口经 API（本机主人）调用，不经宿主消息。

function post(message: unknown) {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Electron ParentPort 不是 window.postMessage，没有 targetOrigin 参数。
  process.parentPort.postMessage(message);
}

const relayOrigin = readRelayOrigin(process.env.SIGO_RELAY_ORIGIN);
const started = await startCompanion({
  host: "desktop",
  stateDirectory: process.env.SIGO_STATE_DIR || join(homedir(), ".sigo"),
  // 本机监听服务桌面窗口（主进程经 loopback 以本机主人身份转发，ADR-0014）与中继隧道转入；
  // 端口由系统分配，主进程从状态目录里的本机凭据读到地址。
  port: 0,
  ...(relayOrigin && { relayOrigin }),
});
// 状态目录已被另一个 Companion 持有（例如命令行的 sigo）：不启动第二个，把持有者告诉主进程，
// 由 CompanionHost 进入 external（桌面改作客户端连它）、请本进程停止，等持有者退出再接手。
const companion = started.kind === "started" ? started.companion : undefined;
if (started.kind === "already_running") post({ kind: "already-running", holder: started.holder });

process.parentPort.on("message", ({ data }: { data: unknown }) => {
  const message = hostMessageSchema.safeParse(data);
  if (!message.success) return;
  if (message.data === "refresh-relay") companion?.refreshRelay();
  else if (message.data === "switch-core") companion?.switchCore();
  else
    void (companion?.stop() ?? Promise.resolve()).then(() => {
      process.exit(0);
    });
});
if (companion) post("ready");
