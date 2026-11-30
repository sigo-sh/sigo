import { openBrowserChannel, TunnelSocket, waitForTunnel } from "@sigo/relay-tunnel";

import {
  isAccountToken,
  MAX_RELAY_REQUEST_BODY,
  relayEnvironmentPath,
  relaySocketUrl,
  RELAY_PROTOCOL,
  responseFrame,
  TUNNEL_IDLE_MS,
  TUNNEL_FOLLOW_UP_PATHS,
  TUNNEL_TIMEOUT_MS,
  type TunnelFollowUp,
  type TunnelRequest,
  type TunnelResponseHead,
} from "./contract.ts";

// 设备侧的中继客户端（Web 与手机共用，React-free，只用 WebSocket 与 WebCrypto）：每个环境 API 请求开一条
// 经中继的端到端加密隧道。中继凭账号 JWT 放行，只见密文；AccessSession 在加密响应头里下发，由调用方保存。

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** 打开中继 WebSocket：浏览器直接 `new WebSocket`，App 另带自己的 Origin 头。 */
export type OpenRelaySocket = (url: URL, protocols: string[]) => WebSocket;

export interface RelayTunnelTarget {
  /** 账号服务（同时是中继）的 origin。 */
  service: URL;
  environmentId: string;
  /** 环境公钥（账号服务列出的 publicKey），核对环境在握手里的签名。 */
  pin: string;
  /** 账号 JWT，中继据此放行隧道。 */
  credential: string;
  openSocket: OpenRelaySocket;
}

export interface RelayTunnelResponse {
  head: TunnelResponseHead;
  /** 依次产出响应体分块；读完、出错或调用方提前结束时关闭隧道。 */
  body: AsyncGenerator<Uint8Array<ArrayBuffer>, void, undefined>;
  /**
   * 在同一条隧道上发后续请求（SIGO-189，见 `TunnelFollowUp`）：按调用顺序加密发出，不等回复。
   * 路径不在允许列表或请求体超限时抛错；隧道已关时抛错。
   */
  send(followUp: TunnelFollowUp): Promise<void>;
  close(): void;
}

function readHeaders(bytes: Uint8Array<ArrayBuffer>): TunnelResponseHead {
  if (bytes[0] !== responseFrame.headers) throw new Error("Missing environment response.");
  const value: unknown = JSON.parse(decoder.decode(bytes.subarray(1)));
  if (
    typeof value !== "object" ||
    !value ||
    !("status" in value) ||
    typeof value.status !== "number" ||
    !Number.isInteger(value.status) ||
    value.status < 200 ||
    value.status > 599 ||
    !("contentType" in value) ||
    typeof value.contentType !== "string"
  )
    throw new Error("Invalid environment response.");
  const session = "session" in value ? value.session : undefined;
  if (session !== undefined && session !== null && typeof session !== "string")
    throw new Error("Invalid environment session.");
  return {
    status: value.status,
    contentType: value.contentType,
    ...(session !== undefined && { session }),
  };
}

/**
 * 经中继向环境发一个 `/api/*` 请求，等到加密响应头后返回；响应体按需逐帧解密。
 * `signal` 管整个请求的生命周期（含读响应体）；握手和每帧空闲各有超时。
 * `beforeSend` 在发送初始请求帧前同步执行，可抛错拦下已失效的操作。
 */
export async function requestThroughRelay(
  target: RelayTunnelTarget,
  request: TunnelRequest,
  signal: AbortSignal,
  beforeSend?: () => void,
): Promise<RelayTunnelResponse> {
  if (!isAccountToken(target.credential)) throw new Error("Invalid account token.");
  if (encoder.encode(request.body).byteLength > MAX_RELAY_REQUEST_BODY)
    throw new Error("Environment request is too large.");
  signal.throwIfAborted();
  const url = relaySocketUrl(
    target.service,
    relayEnvironmentPath(target.environmentId) + "/browser",
  );
  const socket = target.openSocket(url, [RELAY_PROTOCOL, target.credential]);
  const tunnel = new TunnelSocket(socket, signal);
  const handshake = AbortSignal.any([signal, AbortSignal.timeout(TUNNEL_TIMEOUT_MS)]);
  try {
    await waitForTunnel(socket, handshake);
    const channel = await openBrowserChannel(
      target.environmentId,
      target.pin,
      await tunnel.read(handshake),
      encoder.encode(JSON.stringify(request)),
    );
    await tunnel.send(channel.encrypted, handshake, beforeSend);
    const head = readHeaders(await channel.decrypt(await tunnel.read(handshake)));
    async function* body() {
      try {
        while (true) {
          const idle = AbortSignal.any([signal, AbortSignal.timeout(TUNNEL_IDLE_MS)]);
          const frame = await channel.decrypt(await tunnel.read(idle));
          if (frame[0] === responseFrame.heartbeat && frame.length === 1) continue;
          if (frame[0] === responseFrame.end && frame.length === 1) return;
          if (frame[0] !== responseFrame.data || frame.length < 2)
            throw new Error("Invalid environment response frame.");
          yield frame.subarray(1);
        }
      } finally {
        tunnel.close();
      }
    }
    let sending = Promise.resolve();
    function send(followUp: TunnelFollowUp) {
      if (!TUNNEL_FOLLOW_UP_PATHS.includes(followUp.path))
        return Promise.reject(new Error("Unsupported tunnel follow-up."));
      if (encoder.encode(followUp.body).byteLength > MAX_RELAY_REQUEST_BODY)
        return Promise.reject(new Error("Environment request is too large."));
      // 加密计数器要求按序：串起来逐个加密、发送。
      const next = sending.then(async () => {
        const sealed = await channel.seal(encoder.encode(JSON.stringify(followUp)));
        await tunnel.send(sealed, signal);
      });
      sending = next.catch(() => undefined);
      return next;
    }
    return { head, body: body(), send, close: () => tunnel.close() };
  } catch (error) {
    tunnel.close();
    throw error;
  }
}
