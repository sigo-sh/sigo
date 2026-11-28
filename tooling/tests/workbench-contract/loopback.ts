import { join } from "node:path";

import { startCompanion } from "../../../apps/companion/src/daemon.ts";
import { issueLocalOwnerToken, readLocalCredential } from "../../../contexts/access/src/server.ts";
import { localOwnerClient, type WorkbenchTransport, type WorkbenchWire } from "./harness.ts";

// Companion 的 loopback 监听（`127.0.0.1`，Host 与 Origin 必须是本机页面）。本机直连只认本机主人（ADR-0014）：
// 像 `sigo open` 一样读状态目录里的本机凭据签一次性 token，在 `/api/local/session` 换成 cookie。
// 受信设备只经中继隧道进来，由中继传输覆盖。

/** loopback 传输：Node fetch 打本机监听，带上 Origin 与本机主人 cookie。 */
function loopbackWire(origin: string, cookie: string): WorkbenchWire {
  return {
    async post(path, body, _session, signal) {
      const response = await fetch(new URL(path, origin), {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie },
        body,
        signal,
      });
      return { response };
    },
  };
}

export const loopbackOwner: WorkbenchTransport = {
  name: "loopback",
  identity: "本机主人",
  multiClient: true,
  deviations: {},
  async start({ root, core }) {
    const stateDirectory = join(root, "loopback-state");
    const started = await startCompanion({
      host: "cli",
      stateDirectory,
      coreSockets: [core.socketPath],
      // 状态目录没挂账号、也不给中继地址：只有本机监听。
      port: 0,
    });
    if (started.kind !== "started") throw new Error("Companion 没有启动。");
    const { companion } = started;
    const origin = `http://127.0.0.1:${companion.port}`;
    return {
      environmentId: (await companion.tickets.issue()).environmentId,
      async client() {
        // 每个客户端（浏览器标签页、窗口）各兑换一次，是各自独立的会话。
        const credential = readLocalCredential(stateDirectory);
        if (!credential) throw new Error("没有本机凭据。");
        const redeemed = await fetch(new URL("/api/local/session", origin), {
          method: "POST",
          headers: { Origin: origin, "Content-Type": "application/json" },
          body: JSON.stringify({ token: issueLocalOwnerToken(credential) }),
        });
        if (redeemed.status !== 200) throw new Error(`本机 token 兑换失败：${redeemed.status}`);
        const [set] = redeemed.headers.getSetCookie();
        const cookie = set?.split(";")[0];
        if (!cookie) throw new Error("兑换没有下发 cookie。");
        return localOwnerClient(loopbackWire(origin, cookie), { kind: "computer" });
      },
      stop: () => companion.stop(),
    };
  },
};
