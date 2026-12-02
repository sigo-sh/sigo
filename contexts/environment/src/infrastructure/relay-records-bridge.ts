import { MAX_RESPONSE_CHUNK } from "@sigo/relay-tunnel";
import {
  RecordsMessageAssembler,
  RELAY_RECORDS_CONTENT_TYPE,
  RELAY_RECORDS_PATH,
  RELAY_RECORDS_PROTOCOL,
  responseFrame,
  type TunnelResponseHead,
} from "@sigo/relay/contract";

// 中继隧道 ↔ 本机数据通道（ADR-0028，SIGO-293）：浏览器经中继请求 `RELAY_RECORDS_PATH` 时，Companion 的中继连接器
// 不走 HTTP，而是以受信设备身份（`X-Sigo-Tunnel` + AccessSession cookie + 查询串里的 observe 持钥证明）打开本机
// 监听上的数据通道 WebSocket，两头搬运记录字节：授权、撤权、接管仲裁都由本机数据通道按设备身份执行，这里不解析记录。

const encoder = new TextEncoder();

/** 往中继发但还没发出去的下行字节上限：超过说明浏览器那头收不动，关掉通道（客户端重连后重新挂载）。 */
const MAX_PENDING_DOWNSTREAM = 8 * 1024 * 1024;

/**
 * Node 的 WebSocket（undici）另接受 `{ protocols, headers }`：受信设备的身份头只能在握手时带上。DOM 的类型里没有这个
 * 重载，这里按 Node 的实际签名描述一次。
 */
type NodeWebSocketConstructor = new (
  url: URL,
  init: { protocols: string[]; headers: Record<string, string> },
) => WebSocket;
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node 运行时的 WebSocket 支持 init 对象，DOM 类型没有这个重载
const NodeWebSocket = WebSocket as unknown as NodeWebSocketConstructor;

export interface RecordsBridgeOptions {
  /** 本机监听（数据通道 WebSocket 所在端口）与它的 origin。 */
  local: { port: number; origin: URL; tunnelKey: string };
  /** 首个请求体：observe 持钥证明的 JSON。 */
  proof: string;
  /** 这条隧道的 AccessSession cookie。 */
  cookie: string | undefined;
  /** 隧道活着的期间；中止时关掉本机 WebSocket。 */
  signal: AbortSignal;
  /** 发一帧响应（头、数据、结束），按序加密发出。 */
  send(kind: number, content?: Uint8Array<ArrayBuffer>): Promise<void>;
  /** 依次读浏览器的后续请求明文（上行分段）。隧道关闭时抛错或结束。 */
  followUps: AsyncIterable<Uint8Array<ArrayBuffer>>;
}

/** 本机数据通道 WebSocket 的地址：证明原样以 base64url 放进查询串（握手没有请求体）。 */
export function localRecordsUrl(port: number, proof: string): URL {
  const url = new URL(RELAY_RECORDS_PATH, `ws://127.0.0.1:${port}`);
  if (proof) url.searchParams.set("proof", Buffer.from(proof).toString("base64url"));
  return url;
}

/**
 * 搬运一条数据通道直到任一头结束。本机 WebSocket 打不开（证明不对、会话失效、Companion 拒绝）时回 502；
 * 打开后回 200，之后本机 WebSocket 关闭即发结束帧。
 */
export async function bridgeRecords(options: RecordsBridgeOptions): Promise<void> {
  const { local, signal } = options;
  const send = (kind: number, content?: Uint8Array<ArrayBuffer>) => options.send(kind, content);
  const socket = new NodeWebSocket(localRecordsUrl(local.port, options.proof), {
    protocols: [RELAY_RECORDS_PROTOCOL],
    headers: {
      Origin: local.origin.origin,
      "X-Sigo-Tunnel": local.tunnelKey,
      ...(options.cookie && { Cookie: options.cookie }),
    },
  });
  socket.binaryType = "arraybuffer";
  const stop = () => socket.close();
  signal.addEventListener("abort", stop, { once: true });
  // 下行搬运在握手前就挂好：Companion 在 open 之后立刻发 hello，若等响应头发完再挂 message 监听，
  // 这之间到的记录会丢。消息先排在 `headersSent` 之后，响应头（200）发出后才依次转发。
  let pending = 0;
  let sendHeaders!: () => void;
  const headersSent = new Promise<void>((resolve) => {
    sendHeaders = resolve;
  });
  let downstream = headersSent;
  socket.addEventListener("message", ({ data }) => {
    if (!(data instanceof ArrayBuffer) || data.byteLength === 0) return;
    pending += data.byteLength;
    if (pending > MAX_PENDING_DOWNSTREAM) {
      socket.close();
      return;
    }
    const bytes = new Uint8Array(data);
    downstream = downstream.then(async () => {
      for (let offset = 0; offset < bytes.byteLength; offset += MAX_RESPONSE_CHUNK)
        await send(responseFrame.data, bytes.slice(offset, offset + MAX_RESPONSE_CHUNK));
      pending -= bytes.byteLength;
    });
    downstream.catch(() => socket.close());
  });
  try {
    const opened = await new Promise<boolean>((resolve) => {
      socket.addEventListener("open", () => resolve(true), { once: true });
      socket.addEventListener("close", () => resolve(false), { once: true });
    });
    const closed = new Promise<void>((resolve) => {
      if (socket.readyState === WebSocket.CLOSED) resolve();
      else socket.addEventListener("close", () => resolve(), { once: true });
    });
    if (!opened) {
      const head: TunnelResponseHead = { status: 502, contentType: "application/json" };
      await send(responseFrame.headers, encoder.encode(JSON.stringify(head)));
      await send(
        responseFrame.data,
        encoder.encode(JSON.stringify({ error: "records_unavailable" })),
      );
      await send(responseFrame.end);
      return;
    }
    const head: TunnelResponseHead = { status: 200, contentType: RELAY_RECORDS_CONTENT_TYPE };
    await send(responseFrame.headers, encoder.encode(JSON.stringify(head)));
    sendHeaders();

    const upstream = (async () => {
      const assembler = new RecordsMessageAssembler();
      for await (const piece of options.followUps) {
        const message = assembler.push(piece);
        if (message && socket.readyState === WebSocket.OPEN) socket.send(message);
      }
    })();
    upstream.catch(() => socket.close());

    await closed;
    await downstream.catch(() => undefined);
    if (!signal.aborted) await send(responseFrame.end);
  } finally {
    signal.removeEventListener("abort", stop);
    socket.close();
  }
}
