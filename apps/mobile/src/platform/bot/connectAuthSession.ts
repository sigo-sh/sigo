// mobile 的 OAuth 授权交接端口（SIGLA-2392，ADR-0295 §5）：系统认证会话——iOS `ASWebAuthenticationSession`、Android Custom Tabs。
// 不开 ephemeral：保留浏览器里已登录的 Google（不用所有者再输一遍密码）。共用回调 302 到本网络 App 的 `<scheme>://connections/done`
// （`mobileConnectReturnUrl`，ADR-0303 §3），会话截住它即关；
// 结果只从草稿状态得知（ADR-0295 §6），回跳 URL 上只读一样东西：新账号待确认时的完成码 `?c=`（ADR-0302，SIGLA-2393）——它只交给
// 开会话的这个 App，确认新连接要出示它。不用内嵌 WebView（Google 禁止，RFC 8252）。
import { openAuthSessionAsync } from "expo-web-browser";

import type { ConnectAuthSessionPort } from "@sigla/connectors";
import { completionCodeOf } from "@sigla/connectors/shell";

import { mobileConnectReturnUrl } from "../deeplink/connectionsReturnIntent";

export const MOBILE_CONNECT_AUTH_PORT: ConnectAuthSessionPort = {
  kind: "session",
  client: "mobile",
  openSession: async (url) => {
    const result = await openAuthSessionAsync(url, mobileConnectReturnUrl(), {
      preferEphemeralSession: false,
    });
    return result.type === "success"
      ? { kind: "returned", code: completionCodeOf(result.url) }
      : { kind: "dismissed" };
  },
};
