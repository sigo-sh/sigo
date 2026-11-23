// web / 桌面的 OAuth 授权交接端口（SIGLA-2391 / SIGLA-2392，ADR-0295 §5）。由壳适配器（`shellAdapter().connectAuth`）挑一份。
// web：点击的同步段里先开一个空白弹窗（避开弹窗拦截），拿到授权 URL 后再导航；拿不到窗（被拦）回 null，页面改显「Open <Provider> sign-in」让所有者再点一次。不用整页跳转（丢聊天与在编辑的授予），不用内嵌
// WebView（Google 禁止）。
import type {
  ConnectAuthExternalPort,
  ConnectAuthPopupPort,
  ConnectAuthWindow,
} from "@sigla/connectors";
import { CONNECT_DONE_CHANNEL, decodeConnectDoneMessage } from "@sigla/connectors/shell";

const POPUP_FEATURES = "popup,width=520,height=640";

export function openConnectAuthWindow(): ConnectAuthWindow | null {
  const popup = window.open("about:blank", "sigla-connect", POPUP_FEATURES);
  if (popup === null) return null;
  // 不清 `opener`：Chrome 只让「被脚本打开、且还连着 opener」的窗口自己 `window.close()`，「已完成」页要靠它自关。opener 只暴露给
  // 授权方（Google）与我们自己的「已完成」页。
  return {
    navigate: (url) => {
      popup.location.href = url;
    },
    closed: () => popup.closed,
    close: () => popup.close(),
  };
}

/**
 * 完成码（ADR-0302）：回调落到本 origin 的静态页 `/connect-done.html`，它把 fragment 里的完成码经同源 BroadcastChannel 广播出来。
 * 只有同一浏览器、同一 origin 的页面收得到——授权链接被转给别人时，完成页在别人的浏览器里，这里永远收不到。
 */
function onConnectCompletion(listener: (code: string | null) => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  const channel = new BroadcastChannel(CONNECT_DONE_CHANNEL);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    const message = decodeConnectDoneMessage(event.data);
    if (message !== null) listener(message.code);
  };
  return () => channel.close();
}

export const WEB_CONNECT_AUTH_PORT: ConnectAuthPopupPort = {
  kind: "popup",
  client: "web",
  openWindow: openConnectAuthWindow,
  onCompletion: onConnectCompletion,
};

/**
 * 桌面壳的授权交接（SIGLA-2392 / SIGLA-2393，ADR-0295 §5 / ADR-0302）：授权页在系统默认浏览器里开（拿得到浏览器里已登录的 Google 与密码
 * 管理器，RFC 8252）。不另开 preload 桥打开链接：桌面 main 对渲染层的 `window.open` 一律拒开新窗口、把 http(s) 链接交给
 * `shell.openExternal`（`security.ts`），正好就是这条路。回调落到 `/connect/done?app=desktop`，那页打开 `sigla(-testnet)://connections/done`
 *（新账号待确认时带完成码），main 把窗口带到前台并经 `deepLinks.onConnectReturn` 交回完成码；窗口重新聚焦也算「所有者回来了」（没有码），
 * hook 立即查一次草稿。
 */
export function desktopConnectAuthPort(
  onConnectReturn: (listener: (code: string | null) => void) => () => void,
): ConnectAuthExternalPort {
  return {
    kind: "external",
    client: "desktop",
    openExternal: (url) => {
      window.open(url, "_blank", "noopener,noreferrer");
    },
    onReturn: (listener) => {
      const focused = () => listener(null);
      window.addEventListener("focus", focused);
      const offReturn = onConnectReturn(listener);
      return () => {
        window.removeEventListener("focus", focused);
        offReturn();
      };
    },
  };
}
