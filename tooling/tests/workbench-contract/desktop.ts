import { join } from "node:path";

import { startCompanion } from "../../../apps/companion/src/daemon.ts";
import { CompanionClient } from "../../../apps/desktop/src/companion-client.ts";
import {
  serveWorkbenchApi,
  type WorkbenchWindow,
} from "../../../apps/desktop/src/workbench-protocol.ts";
import { localOwnerClient, type WorkbenchTransport } from "./harness.ts";

// 桌面协议（`sigo-local://workbench/api/…`，ADR-0011、ADR-0014）：协议 handler 把请求经 loopback 转给这台电脑
// 唯一的 Companion，以本机主人身份。这里不起 Electron，直接以同一入口驱动：窗口身份（独占分区、当前窗口）
// 由协议 handler 核对，适配器只开「窗口」——每个窗口一个本机主人会话，与本机浏览器、中继共用同一个裁决者。

export const desktopProtocol: WorkbenchTransport = {
  name: "桌面协议",
  identity: "本机主人",
  multiClient: true,
  deviations: {},
  async start({ root, core }) {
    const stateDirectory = join(root, "desktop-state");
    const started = await startCompanion({
      host: "desktop",
      stateDirectory,
      coreSockets: [core.socketPath],
      // 状态目录没挂账号、也不给中继地址：只有本机监听。
      port: 0,
    });
    if (started.kind !== "started") throw new Error("Companion 没有启动。");
    const { companion } = started;
    const companionClient = new CompanionClient({ stateDirectory });
    const environmentId = (await companion.tickets.issue()).environmentId;
    const windows: WorkbenchWindow[] = [];
    const noRemote = () => Promise.reject(new Error("契约测试不经桌面转发其他电脑。"));
    return {
      environmentId,
      async client() {
        const window: WorkbenchWindow = {
          lifetime: new AbortController(),
          companion: companionClient.session(),
        };
        windows.push(window);
        return localOwnerClient(
          {
            async post(path, body, _session, signal) {
              const request = new Request(`sigo-local://workbench${path}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body,
                signal,
              });
              return {
                response: await serveWorkbenchApi(request, window, {
                  environmentId,
                  remote: noRemote,
                }),
              };
            },
          },
          { kind: "computer" },
        );
      },
      async stop() {
        for (const window of windows) window.lifetime.abort();
        await companion.stop();
      },
    };
  },
};
