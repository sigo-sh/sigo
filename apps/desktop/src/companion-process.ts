import { homedir } from "node:os";
import { join } from "node:path";

import { startCompanion } from "@herdbeat/companion/daemon";
import { discoverLocalCoreSockets } from "@herdbeat/environment/server";
import { readRelayOrigin } from "@herdbeat/relay/contract";

// 桌面托管的 Companion：在 Electron utility process 里运行，关窗后继续在线，退出 App 时由主进程要求停止。
// core 每次连接前重新发现，和桌面工作台看到的是同一组本机 core。

const relayOrigin = readRelayOrigin(process.env.HERDBEAT_RELAY_ORIGIN);
const companion = await startCompanion({
  stateDirectory: process.env.HERDBEAT_STATE_DIR || join(homedir(), ".herdbeat"),
  coreSockets: discoverLocalCoreSockets,
  // 中继是跨网入口，本机监听只给隧道转发用，端口由系统分配，避免与单独运行的 Companion 冲突。
  port: 0,
  ...(relayOrigin && { relayOrigin }),
});

process.parentPort.on("message", ({ data }: { data: unknown }) => {
  if (data === "refresh-relay") companion.refreshRelay();
  else if (data === "stop")
    void companion.stop().then(() => {
      process.exit(0);
    });
});
// oxlint-disable-next-line unicorn/require-post-message-target-origin -- Electron ParentPort 不是 window.postMessage，没有 targetOrigin 参数。
process.parentPort.postMessage("ready");
