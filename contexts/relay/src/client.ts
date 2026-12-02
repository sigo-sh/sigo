import { openBrowserChannel, TunnelSocket, waitForTunnel } from "@sigo/relay-tunnel";

import {
  isAccountToken,
  MAX_RELAY_REQUEST_BODY,
  relayEnvironmentPath,
  RELAY_RECORDS_PATH,
  relaySocketUrl,
  RELAY_PROTOCOL,
  responseFrame,
  TUNNEL_IDLE_MS,
  tunnelFollowUpSchema,
  TUNNEL_TIMEOUT_MS,
  type TunnelFollowUp,
  type TunnelRequest,
  type TunnelResponseHead,
  splitRecordsMessage,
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
  send(followUp: TunnelFollowUp, beforeSend?: () => void): Promise<void>;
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

/** 握手到加密响应头：开中继 WebSocket、核对环境签名、发出首个请求、读回响应头。 */
async function openTunnel(
  target: RelayTunnelTarget,
  request: TunnelRequest,
  signal: AbortSignal,
  beforeSend?: () => void,
) {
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
    return { tunnel, channel, head };
  } catch (error) {
    tunnel.close();
    throw error;
  }
}

/** 逐帧解密响应体：跳过心跳，读到结束帧返回；每帧有空闲超时。结束（含出错、提前退出）时关隧道。 */
async function* readBody(
  tunnel: TunnelSocket,
  decrypt: (data: Uint8Array<ArrayBuffer>) => Promise<Uint8Array<ArrayBuffer>>,
  signal: AbortSignal,
) {
  try {
    while (true) {
      const idle = AbortSignal.any([signal, AbortSignal.timeout(TUNNEL_IDLE_MS)]);
      const frame = await decrypt(await tunnel.read(idle));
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

/** 把发送串起来：加密计数器要求按序逐个加密、发出。 */
function serialSender() {
  let sending = Promise.resolve();
  return (task: () => Promise<void>) => {
    const next = sending.then(task);
    sending = next.catch(() => undefined);
    return next;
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
  const { tunnel, channel, head } = await openTunnel(target, request, signal, beforeSend);
  const serial = serialSender();
  function send(followUp: TunnelFollowUp, beforeSend?: () => void) {
    if (!tunnelFollowUpSchema.safeParse(followUp).success)
      return Promise.reject(new Error("Invalid tunnel follow-up."));
    return serial(async () => {
      const sealed = await channel.seal(encoder.encode(JSON.stringify(followUp)));
      await tunnel.send(sealed, signal, beforeSend);
    });
  }
  return {
    head,
    body: readBody(tunnel, channel.decrypt, signal),
    send,
    close: () => tunnel.close(),
  };
}

/** 经中继的终端数据通道（SIGO-293，见 `records-tunnel.ts`）。 */
export interface RelayRecordsTunnel {
  head: TunnelResponseHead;
  /** 下行记录字节（分块不按记录对齐）；读完、出错或提前结束时关闭隧道。 */
  body: AsyncGenerator<Uint8Array<ArrayBuffer>, void, undefined>;
  /** 发一条上行消息（一条或多条完整记录）：按调用顺序分段加密发出。隧道已关时拒绝。 */
  send(message: Uint8Array): Promise<void>;
  close(): void;
}

/**
 * 打开经中继的终端数据通道：`proof` 是 observe 用途的持钥证明 JSON（Companion 放进本机数据通道握手），
 * `session` 是这台电脑的 AccessSession。响应头 200 表示本机数据通道已接上，其余状态由调用方按打不开处理。
 */
export async function openRecordsThroughRelay(
  target: RelayTunnelTarget,
  request: { proof: string; session: string | null },
  signal: AbortSignal,
): Promise<RelayRecordsTunnel> {
  const { tunnel, channel, head } = await openTunnel(
    target,
    { path: RELAY_RECORDS_PATH, body: request.proof, session: request.session },
    signal,
  );
  const serial = serialSender();
  return {
    head,
    body: readBody(tunnel, channel.decrypt, signal),
    send(message) {
      let pieces: Uint8Array<ArrayBuffer>[];
      try {
        pieces = splitRecordsMessage(message);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
      return serial(async () => {
        for (const piece of pieces) await tunnel.send(await channel.seal(piece), signal);
      });
    },
    close: () => tunnel.close(),
  };
}
