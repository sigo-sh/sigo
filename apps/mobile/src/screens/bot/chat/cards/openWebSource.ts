// 打开 bot 回答里的网页来源（SIGLA-1659）：一律走系统内置浏览器（iOS SFSafariViewController / Android Custom Tabs），
// 地址栏常显、不折叠——用户看得到实际去了哪个站。只接 http(s)；调用方已按外链白名单放行。
import { openBrowserAsync } from "expo-web-browser";

import { isWebUrl } from "@sigla/agent-tooling";

export function openWebSource(url: string): void {
  if (!isWebUrl(url)) return;
  openBrowserAsync(url, {
    enableBarCollapsing: false,
    showTitle: true,
    dismissButtonStyle: "close",
  }).catch(() => undefined);
}
