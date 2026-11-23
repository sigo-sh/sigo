import { DESKTOP_NODE_SOCKET_PATH } from "../contract";
import { API_BASE } from "../contract/base";
import {
  decodeDesktopNodeDownFrame,
  DESKTOP_COPY_CHUNK_BYTES,
  DESKTOP_NODE_PING,
  desktopNodeShouldReconnect,
  desktopNodeTicketMessage,
  encodeDesktopNodeFrame,
  type DesktopNodeDownFrame,
  type DesktopNodeMirror,
  type DesktopNodeUpFrame,
} from "../domain/value-objects/desktop/desktopNodeProtocol";

// 桌面执行器替身（SIGLA-2242 Testing Decisions 接缝 B）：在 workerd 集成测里用真 HTTP + 真 WS 连所有者 DO，走完
// enroll → claim → 节点密钥签名换 ticket → `/ws?node=`。边界就是节点线协议本身，不另建生产端口。
// 可脚本化：回任意上行帧（含未知帧）、篡改签名 / 时间 / nonce、报旧版本、主动断线。

export type FakeFetch = (request: Request) => Promise<Response>;

export const FAKE_DESKTOP_APP_VERSION = "1.0.0";

export const FAKE_DESKTOP_MIRROR: DesktopNodeMirror = {
  enabled: true,
  trusted: false,
  approvers: [],
  capabilities: { browser: true, files: true, shell: true },
};

export interface FakeDesktopNodeOptions {
  readonly fetch: FakeFetch;
  readonly origin: string;
}

/** 一次下发（解码后的 `dispatch` 帧）：测试按它脚本化确认状态与结果。 */
export interface FakeDesktopDispatch {
  readonly actionId: string;
  readonly toolCallId: string;
  readonly action: Readonly<Record<string, unknown>>;
}

export type FakeDesktopDispatchHandler = (
  dispatch: FakeDesktopDispatch,
  node: FakeDesktopNode,
) => void;

export interface TicketOverrides {
  readonly ts?: number;
  readonly nonce?: string;
  readonly appVersion?: string;
  /** 用另一把私钥签（模拟别人冒充）。 */
  readonly signWith?: CryptoKey;
}

export class FakeDesktopNode {
  readonly nodeId: string;
  readonly nodeRef: string;
  readonly name: string;
  /** DO 下发的帧（已解码）；解不出的原样记在 `rawFrames`。 */
  readonly frames: DesktopNodeDownFrame[] = [];
  readonly rawFrames: string[] = [];
  closed: { readonly code: number; readonly reason: string } | null = null;
  private socket: WebSocket | null = null;
  private readonly options: FakeDesktopNodeOptions;
  private readonly keys: CryptoKeyPair;
  private dispatchHandler: FakeDesktopDispatchHandler | null = null;

  private constructor(
    options: FakeDesktopNodeOptions,
    keys: CryptoKeyPair,
    claimed: { nodeId: string; nodeRef: string; name: string },
  ) {
    this.options = options;
    this.keys = keys;
    this.nodeId = claimed.nodeId;
    this.nodeRef = claimed.nodeRef;
    this.name = claimed.name;
  }

  /** 渲染层那一步：`client = desktop` 会话调 enroll。回 HTTP 状态与（成功时）接入码。 */
  static async enroll(
    options: FakeDesktopNodeOptions & { readonly sessionToken: string; readonly name?: string },
  ): Promise<{ status: number; code?: string; nodeId?: string; name?: string }> {
    const response = await options.fetch(
      new Request(`${options.origin}${API_BASE}/desktop-nodes/enroll`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.sessionToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(options.name === undefined ? {} : { name: options.name }),
      }),
    );
    if (response.status !== 201) return { status: response.status };
    const body = (await response.json()) as { code: string; nodeId: string; name: string };
    return { status: 201, ...body };
  }

  /** 执行器那一步：生成节点密钥，带接入码认领。不是 201 时回状态码。 */
  static async claim(
    options: FakeDesktopNodeOptions & { readonly code: string },
  ): Promise<FakeDesktopNode | number> {
    const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    const publicKey = toBase64Url(
      new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)),
    );
    const response = await options.fetch(
      new Request(`${options.origin}${API_BASE}/desktop-nodes/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: options.code, publicKey }),
      }),
    );
    if (response.status !== 201) return response.status;
    const claimed = (await response.json()) as { nodeId: string; nodeRef: string; name: string };
    return new FakeDesktopNode(options, keys, claimed);
  }

  /** enroll + claim 一步到位（前置摆设用）。 */
  static async pair(
    options: FakeDesktopNodeOptions & { readonly sessionToken: string; readonly name?: string },
  ): Promise<FakeDesktopNode> {
    const enrolled = await FakeDesktopNode.enroll(options);
    if (enrolled.code === undefined) throw new Error(`enroll failed: ${String(enrolled.status)}`);
    const node = await FakeDesktopNode.claim({ ...options, code: enrolled.code });
    if (typeof node === "number") throw new Error(`claim failed: ${String(node)}`);
    return node;
  }

  /** 同一台电脑（同一把节点密钥）另起一条连接（睡醒重连 / 旧 socket 半开时新连接进来）；旧实例的连接不动。 */
  twin(): FakeDesktopNode {
    return new FakeDesktopNode(this.options, this.keys, {
      nodeId: this.nodeId,
      nodeRef: this.nodeRef,
      name: this.name,
    });
  }

  /** 节点密钥签 `{ nodeId, ts, nonce }` 换一次性 ticket。回 HTTP 状态与（成功时）ticket。 */
  async requestTicket(
    overrides: TicketOverrides = {},
  ): Promise<{ status: number; ticket?: string; error?: string }> {
    const ts = overrides.ts ?? Date.now();
    const nonce = overrides.nonce ?? randomNonce();
    const signature = toBase64Url(
      new Uint8Array(
        await crypto.subtle.sign(
          "Ed25519",
          overrides.signWith ?? this.keys.privateKey,
          desktopNodeTicketMessage({ nodeId: this.nodeId, ts, nonce }),
        ),
      ),
    );
    const response = await this.options.fetch(
      new Request(`${this.options.origin}${API_BASE}/desktop-nodes/ticket`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nodeRef: this.nodeRef,
          ts,
          nonce,
          signature,
          appVersion: overrides.appVersion ?? FAKE_DESKTOP_APP_VERSION,
        }),
      }),
    );
    const body = (await response.json().catch(() => ({}))) as { ticket?: string; error?: string };
    return { status: response.status, ...body };
  }

  /** 换 ticket + `/ws?node=` 升级 + 发 `hello`。回 101 或失败那一步的状态码。 */
  async connect(
    options: TicketOverrides & {
      readonly mirror?: DesktopNodeMirror;
      readonly hello?: boolean;
    } = {},
  ): Promise<number> {
    const ticket = await this.requestTicket(options);
    if (ticket.ticket === undefined) return ticket.status;
    const status = await this.upgrade(ticket.ticket);
    if (status === 101 && options.hello !== false) {
      this.send({
        type: "hello",
        appVersion: options.appVersion ?? FAKE_DESKTOP_APP_VERSION,
        mirror: options.mirror ?? FAKE_DESKTOP_MIRROR,
        inflight: [],
        background: [],
      });
    }
    return status;
  }

  /** 只做 WS 升级（拿已有的 ticket，验一次性）。 */
  async upgrade(ticket: string, nodeId: string = this.nodeId): Promise<number> {
    const response = await this.options.fetch(
      new Request(
        `${this.options.origin}${DESKTOP_NODE_SOCKET_PATH}?node=${encodeURIComponent(nodeId)}&ticket=${encodeURIComponent(ticket)}`,
        { headers: { Upgrade: "websocket" } },
      ),
    );
    const socket = (response as Response & { webSocket?: WebSocket | null }).webSocket;
    if (response.status !== 101 || !socket) return response.status;
    this.closed = null;
    this.socket = socket;
    socket.addEventListener("message", (event) => {
      const text = String(event.data);
      this.rawFrames.push(text);
      const frame = decodeDesktopNodeDownFrame(text);
      if (frame === null) return;
      this.frames.push(frame);
      if (frame.type === "dispatch")
        this.dispatchHandler?.(
          { actionId: frame.actionId, toolCallId: frame.toolCallId, action: frame.action },
          this,
        );
    });
    socket.addEventListener("close", (event) => {
      this.closed = { code: event.code, reason: event.reason };
      if (this.socket === socket) this.socket = null;
    });
    (socket as WebSocket & { accept?: () => void }).accept?.();
    return 101;
  }

  send(frame: DesktopNodeUpFrame): void {
    this.sendRaw(encodeDesktopNodeFrame(frame));
  }

  /**
   * `desktop__copy_to_computer` 的字节分片（SIGLA-2257，规格 §3.1）：按 512 KiB 切、base64 编码，按序发出；调用方随后自己发
   * `result`（`{ path, sizeBytes }`），形状与真执行器一致。
   */
  sendCopyChunks(actionId: string, bytes: Uint8Array): void {
    for (let offset = 0, index = 0; offset < bytes.length; offset += DESKTOP_COPY_CHUNK_BYTES) {
      const chunk = bytes.subarray(
        offset,
        Math.min(offset + DESKTOP_COPY_CHUNK_BYTES, bytes.length),
      );
      this.send({
        type: "copy_chunk",
        actionId,
        index,
        data: toBase64(chunk),
      });
      index += 1;
    }
  }

  /** 脚本化下发处理：收 `dispatch` 时调它（回确认状态 / 结果 / 断线）。 */
  onDispatch(handler: FakeDesktopDispatchHandler | null): this {
    this.dispatchHandler = handler;
    return this;
  }

  /** 最近一次下发（没有 → null）。 */
  get lastDispatch(): FakeDesktopDispatch | null {
    const frame = [...this.frames].reverse().find((item) => item.type === "dispatch");
    return frame === undefined || frame.type !== "dispatch"
      ? null
      : { actionId: frame.actionId, toolCallId: frame.toolCallId, action: frame.action };
  }

  sendRaw(text: string): void {
    if (!this.socket) throw new Error("not connected");
    this.socket.send(text);
  }

  ping(): void {
    this.sendRaw(DESKTOP_NODE_PING);
  }

  /** 主动断线（睡眠 / 网络）。 */
  disconnect(code = 1000): void {
    this.socket?.close(code, "BYE");
    this.socket = null;
  }

  get connected(): boolean {
    return this.socket !== null && this.closed === null;
  }

  /** 按关闭码判断执行器会不会退避重连（4005 / 4006 / 4007 / 4008 不重连）。 */
  get wouldReconnect(): boolean | null {
    return this.closed === null ? null : desktopNodeShouldReconnect(this.closed.code);
  }

  async waitClosed(timeoutMs = 5_000): Promise<{ readonly code: number; readonly reason: string }> {
    const deadline = Date.now() + timeoutMs;
    while (this.closed === null) {
      if (Date.now() > deadline) throw new Error("node connection did not close");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return this.closed;
  }

  async waitFrame(
    match: (frame: DesktopNodeDownFrame) => boolean,
    timeoutMs = 5_000,
  ): Promise<DesktopNodeDownFrame> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = this.frames.find(match);
      if (found) return found;
      if (Date.now() > deadline) throw new Error("expected node frame did not arrive");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

function randomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
