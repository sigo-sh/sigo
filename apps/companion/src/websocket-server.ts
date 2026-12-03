import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

// 本机监听上的最小 WebSocket 服务端（RFC 6455），只给终端数据通道用：只收发二进制消息，不协商扩展，
// 客户端帧必须带掩码，单条消息有上限。文本消息、未知操作码、保留位、超长消息一律关闭连接，不跳过继续。

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const OPCODE = { continuation: 0, text: 1, binary: 2, close: 8, ping: 9, pong: 10 } as const;

const STATUS_TEXT = new Map([
  [400, "Bad Request"],
  [401, "Unauthorized"],
  [403, "Forbidden"],
  [404, "Not Found"],
  [405, "Method Not Allowed"],
  [426, "Upgrade Required"],
  [429, "Too Many Requests"],
  [503, "Service Unavailable"],
]);

/** 握手失败时回的 HTTP 错误（JSON 错误码，与 HTTP API 同一形状），随后断开。 */
export function refuseUpgrade(socket: Duplex, status: number, error: string): void {
  const body = JSON.stringify({ error });
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_TEXT.get(status) ?? "Error"}\r\n` +
      "Content-Type: application/json\r\nCache-Control: no-store\r\nConnection: close\r\n" +
      `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
  );
}

/** 请求是否是合法的 WebSocket 升级；不是时给出拒绝原因。 */
export function upgradeRefusal(request: IncomingMessage): string | undefined {
  const key = request.headers["sec-websocket-key"];
  if (request.method !== "GET") return "method_not_allowed";
  if (request.headers.upgrade?.toLowerCase() !== "websocket") return "invalid_upgrade";
  if (request.headers["sec-websocket-version"] !== "13") return "invalid_upgrade";
  if (typeof key !== "string" || Buffer.from(key, "base64").length !== 16) return "invalid_upgrade";
  return undefined;
}

/** 客户端在 `Sec-WebSocket-Protocol` 里提供的子协议。 */
export function offeredProtocols(request: IncomingMessage): string[] {
  const header = request.headers["sec-websocket-protocol"];
  return typeof header === "string" ? header.split(",").map((value) => value.trim()) : [];
}

export interface BinaryWebSocket {
  /** 排入一条二进制消息；连接已关时忽略。返回此刻待写字节数（调用方据此背压）。 */
  send(data: Uint8Array): number;
  /** 待写字节降到 0 或连接关闭时 resolve。 */
  drained(): Promise<void>;
  /** 发关闭帧并结束连接。 */
  close(code: number, reason: string): void;
  readonly closed: boolean;
}

export interface WebSocketHandlers {
  message(data: Uint8Array): void;
  /** 连接结束（任一方关闭、协议错误、底层断开），只调用一次。 */
  close(): void;
}

/**
 * 完成握手并返回连接。调用方先用 `upgradeRefusal` 校验请求、选好子协议；`maxMessageBytes` 是单条消息
 * （分片拼起来后）的上限，超过即以 1009 关闭。
 */
export function acceptWebSocket(
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  protocol: string,
  maxMessageBytes: number,
  handlers: (connection: BinaryWebSocket) => WebSocketHandlers,
): BinaryWebSocket {
  const accept = createHash("sha1")
    .update(`${String(request.headers["sec-websocket-key"])}${GUID}`)
    .digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${accept}\r\nSec-WebSocket-Protocol: ${protocol}\r\n\r\n`,
  );
  let closed = false;
  let pending: Buffer = Buffer.alloc(0);
  let fragments: Buffer[] = [];
  let fragmentBytes = 0;
  const waiting = new Set<() => void>();

  function wake() {
    for (const resolve of waiting) resolve();
    waiting.clear();
  }

  const connection: BinaryWebSocket = {
    get closed() {
      return closed;
    },
    send(data) {
      if (closed) return 0;
      socket.write(frame(OPCODE.binary, data));
      return socket.writableLength;
    },
    drained() {
      if (closed || socket.writableLength === 0) return Promise.resolve();
      return new Promise((resolve) => waiting.add(resolve));
    },
    close(code, reason) {
      if (closed) return;
      const payload = Buffer.alloc(2 + Buffer.byteLength(reason));
      payload.writeUInt16BE(code);
      payload.write(reason, 2);
      socket.end(frame(OPCODE.close, payload));
      finish();
    },
  };
  let handler: WebSocketHandlers | undefined;

  function finish() {
    if (closed) return;
    closed = true;
    wake();
    handler?.close();
  }

  function fail(code: number, reason: string) {
    connection.close(code, reason);
  }

  /** 解出缓冲里所有完整帧；不完整的留到下次。 */
  function parse() {
    for (;;) {
      if (connection.closed || pending.length < 2) return;
      const first = pending[0] ?? 0;
      const second = pending[1] ?? 0;
      const fin = (first & 0x80) !== 0;
      const opcode = first & 0x0f;
      if ((first & 0x70) !== 0 || (second & 0x80) === 0) return fail(1002, "protocol_error");
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (pending.length < 4) return;
        length = pending.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (pending.length < 10) return;
        const big = pending.readBigUInt64BE(2);
        if (big > BigInt(maxMessageBytes)) return fail(1009, "too_large");
        length = Number(big);
        offset = 10;
      }
      const control = opcode >= 8;
      if (control && (!fin || length > 125)) return fail(1002, "protocol_error");
      if (!control && fragmentBytes + length > maxMessageBytes) return fail(1009, "too_large");
      if (pending.length < offset + 4 + length) return;
      const mask = pending.subarray(offset, offset + 4);
      const payload = Buffer.from(pending.subarray(offset + 4, offset + 4 + length));
      for (let index = 0; index < payload.length; index++)
        payload[index] = (payload[index] ?? 0) ^ (mask[index & 3] ?? 0);
      pending = pending.subarray(offset + 4 + length);
      if (!handleFrame(fin, opcode, payload)) return;
    }
  }

  /** 处理一帧；连接因此结束时返回 false。 */
  function handleFrame(fin: boolean, opcode: number, payload: Buffer): boolean {
    switch (opcode) {
      case OPCODE.ping:
        socket.write(frame(OPCODE.pong, payload));
        return true;
      case OPCODE.pong:
        return true;
      case OPCODE.close:
        connection.close(1000, "");
        return false;
      case OPCODE.binary:
      case OPCODE.continuation: {
        const starts = opcode === OPCODE.binary;
        if (starts === fragments.length > 0) {
          fail(1002, "protocol_error");
          return false;
        }
        fragments.push(payload);
        fragmentBytes += payload.length;
        if (!fin) return true;
        const message = fragments.length === 1 ? payload : Buffer.concat(fragments);
        fragments = [];
        fragmentBytes = 0;
        handler?.message(new Uint8Array(message.buffer, message.byteOffset, message.length));
        return !closed;
      }
      default:
        // 文本消息与未知操作码：这条通道只收二进制记录。
        fail(1003, "binary_only");
        return false;
    }
  }

  handler = handlers(connection);
  // 处理函数建立期间连接就结束了（例如通道一打开就发现会话已失效）：补一次收尾。
  if (closed) handler.close();
  socket.on("data", (chunk: Buffer) => {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    parse();
  });
  socket.on("drain", wake);
  socket.on("close", finish);
  socket.on("error", () => socket.destroy());
  if (head.length) socket.emit("data", head);
  return connection;
}

/** 服务端帧不带掩码。 */
function frame(opcode: number, payload: Uint8Array): Buffer {
  const length = payload.length;
  const header =
    length < 126 ? Buffer.alloc(2) : length < 0x10000 ? Buffer.alloc(4) : Buffer.alloc(10);
  header[0] = 0x80 | opcode;
  if (length < 126) header[1] = length;
  else if (length < 0x10000) {
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}
