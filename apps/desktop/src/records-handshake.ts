import { DESKTOP_WORKBENCH_HOST, DESKTOP_WORKBENCH_SCHEME } from "@sigo/accounts/contract";
import { TERMINAL_RECORDS_PATH } from "@sigo/terminals/contract";

// 数据通道回环握手的请求头（SIGO-289）：Companion 不由桌面托管（命令行先起、开发模式）时，页面的数据通道 worker
// 直连 Companion 本机监听上的 `/api/terminal/records`。本机主人 cookie 只在主进程，页面拿不到：主进程在
// webRequest 里给这一个握手补上 cookie 与 Companion 认的 Origin（与主进程经 loopback 转发 HTTP 时相同），
// 终端字节之后在 WebSocket 上直达 worker，主进程不经手。不依赖 Electron，单测直接调。

const WORKBENCH_ORIGIN = `${DESKTOP_WORKBENCH_SCHEME}://${DESKTOP_WORKBENCH_HOST}`;

/** 窗口本机主人会话此刻的 cookie（`名=值`）与它所在 Companion 的 origin。 */
export interface RecordsOwner {
  cookie: string;
  origin: URL;
}

/**
 * 工作台发往当前 Companion 数据通道的握手：返回补好 cookie 与 Origin 的请求头；别的请求返回 undefined，
 * 由调用方取消。只认字面的 `ws://<Companion 主机:端口>/api/terminal/records`，不带查询与账号。
 */
export function recordsHandshakeHeaders(
  request: { url: string; requestHeaders: Readonly<Record<string, string>> },
  owner: RecordsOwner,
): Record<string, string> | undefined {
  const url = URL.parse(request.url);
  if (
    !url ||
    url.protocol !== "ws:" ||
    url.host !== owner.origin.host ||
    url.pathname !== TERMINAL_RECORDS_PATH ||
    url.search ||
    url.username ||
    url.password
  )
    return undefined;
  const headers: Record<string, string> = {};
  let origin: string | undefined;
  for (const [name, value] of Object.entries(request.requestHeaders)) {
    const lower = name.toLowerCase();
    if (lower === "origin") origin = value;
    else if (lower !== "cookie") headers[name] = value;
  }
  if (origin !== WORKBENCH_ORIGIN) return undefined;
  return { ...headers, Origin: owner.origin.origin, Cookie: owner.cookie };
}
