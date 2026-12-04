import { deviceLabelSchema, type DeviceLabel } from "@sigo/access/contract";
import { AccountSessionExpired, GrantRefused } from "@sigo/accounts/client";
import { readRelayOrigin } from "@sigo/relay/contract";
import { z } from "zod";

import type { RelayAccount } from "../environment/remote-connection.ts";
import { desktopEnvironmentsSchema, type DesktopWorkbench } from "./desktop-workbench.ts";

// 桌面渲染进程经 Web 的中继客户端打开账号下其他电脑（SIGO-167、ADR-0014）：设备钥在本分区的 IndexedDB、
// 中继隧道由渲染进程自己开；账号 Bearer 留在主进程，这里只经 IPC 取中继放行用的短期 JWT、「我的电脑」列表和
// 为本设备公钥代签的一次性 grant。IPC 回的值按外部输入校验。

const credentialSchema = z.union([z.string().min(1), z.null()]);
const grantReplySchema = z.union([
  z.object({ grant: z.string().min(1) }),
  z.object({ refused: z.literal("not_in_account") }),
]);

/** 主进程给出的账号服务（preload 参数）；缺省或不是合法的服务 origin 时为 undefined。 */
export function readDesktopService(bridge: DesktopWorkbench): URL | undefined {
  return typeof bridge.service === "string" ? readRelayOrigin(bridge.service) : undefined;
}

function deviceLabel(bridge: DesktopWorkbench): DeviceLabel {
  const parsed = deviceLabelSchema.safeParse({ name: bridge.deviceName, kind: "computer" });
  return parsed.success ? parsed.data : { name: "Sigo Desktop", kind: "computer" };
}

export function hostRelayAccount(bridge: DesktopWorkbench): RelayAccount {
  return {
    async environments() {
      const listed = desktopEnvironmentsSchema.parse(await bridge.environments());
      if (!listed) throw new AccountSessionExpired("Desktop is signed out.");
      return listed.environments;
    },
    async token() {
      const credential = credentialSchema.parse(await bridge.relay.credential());
      if (credential === null) throw new AccountSessionExpired("Desktop is signed out.");
      return credential;
    },
    async grant(environmentId, key) {
      const reply = grantReplySchema.parse(await bridge.relay.grant(environmentId, key));
      if ("refused" in reply) throw new GrantRefused("Account refused the grant.");
      return reply.grant;
    },
    label: () => deviceLabel(bridge),
  };
}
