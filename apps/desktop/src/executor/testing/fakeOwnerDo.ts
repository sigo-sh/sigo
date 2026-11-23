import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";

import { CLIENT_APP_VERSION_QUERY, parseAppVersion } from "@sigla/client-version";
import {
  DESKTOP_NODE_SOCKET_PATH,
  EXECUTION_TARGET_API_BASE,
} from "@sigla/execution-target/contract";
import {
  decodeDesktopNodeUpFrame,
  DESKTOP_NODE_PING,
  DESKTOP_NODE_PONG,
  desktopNodeTicketMessage,
  encodeDesktopNodeFrame,
  type DesktopNodeDownFrame,
  type DesktopNodeUpFrame,
} from "@sigla/execution-target/server";

import { fromBase64Url } from "../base64url";

/**
 * 本地假所有者 DO（SIGLA-2242 接缝 C）：讲同一份节点线协议——`/desktop-nodes/claim`、节点私钥签名换 ticket
 *（真验 Ed25519 与 nonce 一次性）、`/ws?node=&ticket=` 升级后收发帧、自动回 `pong`。
 * WS 只实现测试要用的子集（文本帧 / close / ping），不引第三方依赖。
 */

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

type TicketOverride = { readonly status: number; readonly error?: string };

export class FakeOwnerDo {
  readonly nodeId = "node-1";
  readonly nodeRef = "ref-node-1";
  readonly nodeName = "Test Mac";
  /** 节点发来的帧（已解码；解不出的不记）。 */
  readonly up: DesktopNodeUpFrame[] = [];
  /** 每次 WS 升级成功加一。 */
  connections = 0;
  ticketRequests = 0;
  /** 下一次（及之后）换 ticket 的回包；null = 正常签发。 */
  ticketOverride: TicketOverride | null = null;
  private publicKey: CryptoKey | null = null;
  private readonly usedNonces = new Set<string>();
  private readonly tickets = new Set<string>();
  private socket: Socket | null = null;
  private readonly server: Server;

  private constructor() {
    this.server = createServer((request, response) => {
      void this.handleHttp(request).then(({ status, body }) => {
        response.writeHead(status, { "Content-Type": "application/json" });
        response.end(JSON.stringify(body));
      });
    });
    this.server.on("upgrade", (request, socket: Socket) => this.upgrade(request, socket));
  }

  static async start(): Promise<FakeOwnerDo> {
    const fake = new FakeOwnerDo();
    await new Promise<void>((resolve) => fake.server.listen(0, "127.0.0.1", resolve));
    return fake;
  }

  get origin(): string {
    return `http://127.0.0.1:${String((this.server.address() as AddressInfo).port)}`;
  }

  get connected(): boolean {
    return this.socket !== null;
  }

  async stop(): Promise<void> {
    this.socket?.destroy();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** DO → 节点。 */
  down(frame: DesktopNodeDownFrame): void {
    if (this.socket === null) throw new Error("node not connected");
    this.socket.write(textFrame(encodeDesktopNodeFrame(frame)));
  }

  /** DO 以关闭码断开（4005 / 4006 / 4003 …）。 */
  close(code: number): void {
    const socket = this.socket;
    if (socket === null) return;
    this.socket = null;
    socket.end(Buffer.from([0x88, 2, code >> 8, code & 0xff]));
  }

  /** 网络断了（无 close 帧）：客户端看到 1006。 */
  drop(): void {
    this.socket?.destroy();
    this.socket = null;
  }

  async waitUp<T extends DesktopNodeUpFrame>(
    match: (frame: DesktopNodeUpFrame) => frame is T,
    timeoutMs = 3_000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.up.find(match);
      if (found !== undefined) return found;
      if (Date.now() > deadline) throw new Error("expected up frame did not arrive");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  async waitConnections(count: number, timeoutMs = 3_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (this.connections < count || this.socket === null) {
      if (Date.now() > deadline) throw new Error(`expected ${String(count)} connections`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  private async handleHttp(
    request: IncomingMessage,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<
      string,
      string | number
    >;
    // 同真 Worker 的最低客户端版本闸（ADR-0319 §6）：不带 / 带错版本头 = 426。
    if (
      parseAppVersion(String(request.headers["x-sigla-app-version"] ?? ""))?.platform !== "desktop"
    )
      return { status: 426, body: { error: "CLIENT_VERSION_UNSUPPORTED" } };
    if (request.url === `${EXECUTION_TARGET_API_BASE}/desktop-nodes/claim`) {
      if (body["code"] !== "good-code") return { status: 401, body: { error: "CODE_INVALID" } };
      this.publicKey = await crypto.subtle.importKey(
        "raw",
        fromBase64Url(String(body["publicKey"])),
        "Ed25519",
        false,
        ["verify"],
      );
      return {
        status: 201,
        body: { nodeId: this.nodeId, nodeRef: this.nodeRef, name: this.nodeName },
      };
    }
    if (request.url === `${EXECUTION_TARGET_API_BASE}/desktop-nodes/ticket`) {
      this.ticketRequests += 1;
      if (this.ticketOverride !== null)
        return {
          status: this.ticketOverride.status,
          body: { error: this.ticketOverride.error ?? "UNAUTHORIZED" },
        };
      const nonce = String(body["nonce"]);
      const valid =
        this.publicKey !== null &&
        body["nodeRef"] === this.nodeRef &&
        !this.usedNonces.has(nonce) &&
        (await crypto.subtle.verify(
          "Ed25519",
          this.publicKey,
          fromBase64Url(String(body["signature"])),
          desktopNodeTicketMessage({ nodeId: this.nodeId, ts: Number(body["ts"]), nonce }),
        ));
      if (!valid) return { status: 401, body: { error: "UNAUTHORIZED" } };
      this.usedNonces.add(nonce);
      const ticket = `ticket-${String(this.usedNonces.size)}`;
      this.tickets.add(ticket);
      return { status: 201, body: { ticket } };
    }
    return { status: 404, body: { error: "NOT_FOUND" } };
  }

  private upgrade(request: IncomingMessage, socket: Socket): void {
    const url = new URL(request.url ?? "/", this.origin);
    const ticket = url.searchParams.get("ticket") ?? "";
    if (
      url.pathname !== DESKTOP_NODE_SOCKET_PATH ||
      url.searchParams.get("node") !== this.nodeId ||
      parseAppVersion(url.searchParams.get(CLIENT_APP_VERSION_QUERY))?.platform !== "desktop" ||
      !this.tickets.delete(ticket)
    ) {
      socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
      return;
    }
    const accept = createHash("sha1")
      .update(`${String(request.headers["sec-websocket-key"])}${WS_GUID}`)
      .digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    // 新连接顶掉旧连接（同 DO 行为）。
    this.socket?.destroy();
    this.socket = socket;
    this.connections += 1;
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const parsed = parseClientFrame(buffer);
        if (parsed === null) return;
        buffer = buffer.subarray(parsed.length);
        if (parsed.opcode === 0x8) {
          if (this.socket === socket) this.socket = null;
          if (socket.writable) socket.end(Buffer.from([0x88, 0]));
          return;
        }
        if (parsed.opcode !== 0x1) continue;
        const text = parsed.payload.toString("utf8");
        if (text === DESKTOP_NODE_PING) {
          socket.write(textFrame(DESKTOP_NODE_PONG));
          continue;
        }
        const frame = decodeDesktopNodeUpFrame(text);
        if (frame !== null) this.up.push(frame);
      }
    });
    // 客户端被 drop / 自己断开时的 ECONNRESET：假 DO 不关心。
    socket.on("error", () => undefined);
    socket.on("close", () => {
      if (this.socket === socket) this.socket = null;
    });
  }
}

function textFrame(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  if (payload.length < 126) return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  if (payload.length < 65_536) {
    const header = Buffer.from([0x81, 126, 0, 0]);
    header.writeUInt16BE(payload.length, 2);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(10);
  header[0] = 0x81;
  header[1] = 127;
  header.writeBigUInt64BE(BigInt(payload.length), 2);
  return Buffer.concat([header, payload]);
}

/** 客户端帧（带掩码）；不完整返回 null。 */
function parseClientFrame(
  buffer: Buffer,
): { opcode: number; payload: Buffer; length: number } | null {
  if (buffer.length < 2) return null;
  const opcode = (buffer[0] ?? 0) & 0x0f;
  const masked = ((buffer[1] ?? 0) & 0x80) !== 0;
  let length = (buffer[1] ?? 0) & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    length = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  const maskOffset = offset;
  if (masked) offset += 4;
  if (buffer.length < offset + length) return null;
  const payload = Buffer.from(buffer.subarray(offset, offset + length));
  if (masked)
    for (let index = 0; index < payload.length; index += 1)
      payload[index] = (payload[index] ?? 0) ^ (buffer[maskOffset + (index % 4)] ?? 0);
  return { opcode, payload, length: offset + length };
}
