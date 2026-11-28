import { join } from "node:path";

import { startCompanion } from "../../../apps/companion/src/daemon.ts";
import { createDevice } from "../environment-client.ts";
import { trustedDeviceClient, type WorkbenchWire, type WorkbenchTransport } from "./harness.ts";

// Companion 的 loopback 监听（`127.0.0.1`，Host 与 Origin 必须是本机监听地址）。现在只认受信设备：设备钥加 AccessSession
// cookie；设备经「添加手机」的 AddDeviceTicket 接入（环境本机签发、设备在 loopback 上兑换），不经账号和中继。
// SIGO-160 加本机主人身份时，另写一个 loopback·本机主人适配器（本机凭据换 cookie），用例不变。

/** loopback 传输：Node fetch 打本机监听，带上 Origin 与会话 cookie；Set-Cookie 里取回新会话。 */
function loopbackWire(origin: string, cookieName: () => string | undefined): WorkbenchWire {
  return {
    async post(path, body, session, signal) {
      const name = cookieName();
      const response = await fetch(new URL(path, origin), {
        method: "POST",
        headers: {
          Origin: origin,
          "Content-Type": "application/json",
          ...(session && name && { Cookie: `${name}=${session}` }),
        },
        body,
        signal,
      });
      const [set] = response.headers.getSetCookie();
      const pair = set?.split(";")[0];
      const separator = pair?.indexOf("=") ?? -1;
      return {
        response,
        ...(pair && separator > 0 && { session: pair.slice(separator + 1) || null }),
      };
    },
  };
}

export const loopbackDevice: WorkbenchTransport = {
  name: "loopback",
  identity: "受信设备",
  multiClient: true,
  deviations: {},
  async start({ root, core }) {
    const started = await startCompanion({
      host: "cli",
      stateDirectory: join(root, "loopback-state"),
      coreSockets: [core.socketPath],
      // 状态目录没挂账号、也不给中继地址：只有本机监听。
      port: 0,
    });
    if (started.kind !== "started") throw new Error("Companion 没有启动。");
    const { companion } = started;
    const origin = `http://127.0.0.1:${companion.port}`;
    let cookie: string | undefined;
    const wire = loopbackWire(origin, () => cookie);
    return {
      environmentId: (await companion.tickets.issue()).environmentId,
      async client(label) {
        const device = await createDevice();
        const { ticket } = await companion.tickets.issue();
        const challenge = await wire.post(
          "/api/challenge",
          JSON.stringify({ purpose: "ticket" }),
          null,
          AbortSignal.timeout(10_000),
        );
        const { challenge: value } = (await challenge.response.json()) as { challenge: string };
        const proof = await device.prove("ticket", value);
        const redeemed = await fetch(new URL("/api/ticket", origin), {
          method: "POST",
          headers: { Origin: origin, "Content-Type": "application/json" },
          body: JSON.stringify({ ...proof, ticket, device: { name: label, kind: "computer" } }),
        });
        if (redeemed.status !== 200) throw new Error(`扫码兑换失败：${redeemed.status}`);
        const [set] = redeemed.headers.getSetCookie();
        const pair = set?.split(";")[0] ?? "";
        const separator = pair.indexOf("=");
        cookie = pair.slice(0, separator);
        return trustedDeviceClient(wire, device, pair.slice(separator + 1), {
          kind: "device",
          name: label,
        });
      },
      stop: () => companion.stop(),
    };
  },
};
