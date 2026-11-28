import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { LocalWorkbench, type WorkbenchWindow } from "../../../apps/desktop/src/local-workbench.ts";
import { loadEnvironmentId } from "../../../contexts/environment/src/server.ts";
import { localOwnerClient, type WorkbenchTransport } from "./harness.ts";

// 桌面协议（`sigo-local://workbench/api/…` 当前的处理方式，ADR-0011）：主进程直连 core，协议 handler 把请求交给
// `LocalWorkbench.serve`。这里不起 Electron，直接以同一入口驱动：窗口身份（独占分区、当前窗口）由协议 handler
// 核对，适配器只模拟「当前窗口」——开新客户端就是开新窗口，旧窗口随之关闭，与桌面一次一个工作台窗口一致。

export const desktopProtocol: WorkbenchTransport = {
  name: "桌面协议",
  identity: "本机主人",
  multiClient:
    "桌面协议只服务当前工作台窗口；桌面与其他客户端的争抢经宿主同步消息转告，SIGO-162 改由同一 Companion 裁决后再纳入",
  deviations: {
    "oversized-body":
      "桌面协议对超限请求体回 413 空体（协议层拒绝），Companion 回 JSON payload_too_large；SIGO-162 改转发 Companion 后消除",
    "inbox-snapshot":
      "桌面协议没有 /api/inbox（Inbox 快照、快速回复只在 Companion），回 404 not_found；SIGO-162 改连 Companion 后消除",
  },
  async start({ root, core }) {
    const stateDirectory = join(root, "desktop-state");
    const environmentId = loadEnvironmentId(stateDirectory);
    const local = new LocalWorkbench({
      coreSource: [core.socketPath],
      environmentId,
      stateDirectory,
    });
    let window: WorkbenchWindow | undefined;
    const noRemote = () => Promise.reject(new Error("契约测试不经桌面转发其他电脑。"));
    return {
      environmentId,
      async client() {
        window?.lifetime.abort();
        const current: WorkbenchWindow = { lifetime: new AbortController(), id: randomUUID() };
        window = current;
        return localOwnerClient(
          {
            async post(path, body, _session, signal) {
              const request = new Request(`sigo-local://workbench${path}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body,
                signal,
              });
              return { response: await local.serve(request, current, noRemote) };
            },
          },
          { kind: "computer" },
        );
      },
      async stop() {
        window?.lifetime.abort();
        local.close();
      },
    };
  },
};
