import { createDevice, environmentFetch, type TestDevice } from "../environment-client.ts";
import { startLinkedEnvironment } from "../linked-environment.ts";
import { trustedDeviceClient, type WorkbenchTransport } from "./harness.ts";

// 中继隧道：本地 Worker（账号 + 中继）上挂到账号的真实 `sigo start`，设备请账号代签 grant 后在端到端加密隧道里接入，
// 与托管 Web、手机走同一条路。隧道把请求以 POST 转进 Companion 的 loopback 监听。

export const relayDevice: WorkbenchTransport = {
  name: "中继",
  identity: "受信设备",
  proofRequired: true,
  multiClient: true,
  deviations: {
    "input-core-stamp":
      "中继隧道只转发状态码与内容类型，输入回执不带 core 时间戳；经中继的按键追踪先只记总延迟（SIGO-189 改传差分时再定）",
  },
  async start({ root, core, browser }) {
    const linked = await startLinkedEnvironment({ browser, root, coreSocket: core.socketPath });
    const { target } = linked;
    // 中继按 IP 限制授权次数（每分钟 20 次）：同名客户端复用已受信的设备，不重复授权。
    const trusted = new Map<string, Promise<{ device: TestDevice; session: string }>>();
    const trust = (label: string) => {
      let entry = trusted.get(label);
      if (!entry) {
        entry = (async () => {
          const device = await createDevice();
          return { device, session: await linked.trust(device, { name: label, kind: "computer" }) };
        })();
        trusted.set(label, entry);
      }
      return entry;
    };
    return {
      environmentId: target.environmentId,
      async client(label) {
        const { device, session } = await trust(label);
        return trustedDeviceClient(
          {
            post: (path, body, current, signal) =>
              environmentFetch(target, path, body, current, signal),
          },
          device,
          session,
          { kind: "device", name: label },
        );
      },
      stop: () => linked.dispose(),
    };
  },
};
