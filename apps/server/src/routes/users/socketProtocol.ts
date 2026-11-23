/**
 * WebSocket 凭据走 `Sec-WebSocket-Protocol`：浏览器 `new WebSocket(url, [协议名, 凭据])` 带不了
 * `Authorization` 头，凭据进 URL 又会落进日志。服务端只回协议名，不回凭据。
 */
export const PAIRING_WS_PROTOCOL = "sigla.pairing";
export const BEARER_WS_PROTOCOL = "sigla.bearer";

export function socketCredential(headers: Headers, protocol: string): string | null {
  const offered = (headers.get("Sec-WebSocket-Protocol") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value !== "");
  if (offered.length !== 2 || offered[0] !== protocol) return null;
  const credential = offered[1] ?? "";
  return /^[A-Za-z0-9_-]{43}$/.test(credential) ? credential : null;
}

/**
 * DO 回的 101 响应头是不可变的；外层中间件（请求 ID / CORS / no-store）还要写头，
 * 故原样带着 `webSocket` 重建一份可写的响应。
 */
export function upgradeResponse(response: Response): Response {
  if (response.status !== 101 || !response.webSocket) return new Response(response.body, response);
  return new Response(null, {
    status: 101,
    webSocket: response.webSocket,
    headers: new Headers(response.headers),
  });
}

/**
 * `webSocketClose` 回关闭帧用的码：`ws.close()` 只收 1000 与 3000–4999，对端的 1005 / 1006 / 1015
 * 等保留码原样回会抛 `Invalid WebSocket close code`（手机切后台断线就是 1006）。其余一律回 1000。
 */
export function closeReplyCode(code: number): number {
  return code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
}
