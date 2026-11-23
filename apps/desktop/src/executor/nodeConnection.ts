import {
  CLIENT_APP_VERSION_HEADER,
  CLIENT_APP_VERSION_QUERY,
  formatAppVersion,
} from "@sigla/client-version";
import {
  DESKTOP_NODE_SOCKET_PATH,
  desktopNodeTicketEndpoint,
} from "@sigla/execution-target/contract";
import {
  decodeDesktopNodeDownFrame,
  DESKTOP_NODE_CLOSE,
  DESKTOP_NODE_PING,
  DESKTOP_NODE_PONG,
  desktopNodeShouldReconnect,
  desktopNodeTicketMessage,
  encodeDesktopNodeFrame,
  type DesktopNodeDownFrame,
  type DesktopNodeUpFrame,
} from "@sigla/execution-target/server";

import type { ConnectionStatus, NodeCredentials } from "../shared/executorChannel";
import { toBase64Url } from "./base64url";

/**
 * 执行器 → 所有者 DO 的出站连接（规格 §2，ADR-0262 §1 / §6，SIGLA-2219 §4）：
 * 节点私钥签 `{ nodeId, ts, nonce }` 换一次性 ticket → `/ws?node=&ticket=` → 收发节点线协议帧。
 *
 * - 断开按关闭码分流：`4005` / `4006` / `4007` / `4008` 不重连，其余（网络、发版、睡眠、`4003`）指数退避重连；
 * - `suspend` 主动断开且不重连，`resume` 立即重连（§2「关闭码」）；
 * - 心跳：文本 `ping`，DO 自动回 `pong`；连续两个周期没收到 `pong` 视为半开连接，断掉重连。
 */

export interface NodeSigner {
  sign(message: Uint8Array<ArrayBuffer>): Promise<Uint8Array>;
}

export interface NodeConnectionOptions {
  readonly credentials: NodeCredentials;
  readonly appVersion: string;
  readonly signer: NodeSigner;
  readonly onOpen: () => void;
  readonly onFrame: (frame: DesktopNodeDownFrame) => void;
  readonly onStatus: (status: ConnectionStatus) => void;
  readonly fetch?: typeof fetch;
  readonly WebSocket?: typeof WebSocket;
  readonly initialBackoffMs?: number;
  readonly maxBackoffMs?: number;
  readonly heartbeatMs?: number;
  readonly random?: () => number;
}

const CLOSE_STATUS: Readonly<Record<number, ConnectionStatus>> = {
  [DESKTOP_NODE_CLOSE.nodeRemoved]: "removed",
  [DESKTOP_NODE_CLOSE.nodeDisabled]: "disabled_remotely",
  [DESKTOP_NODE_CLOSE.nodeReplaced]: "replaced",
  [DESKTOP_NODE_CLOSE.appOutdated]: "outdated",
};

/** 半开连接判定后自己断开用的码（应用段，非协议码）。 */
const HEARTBEAT_LOST = 4900;

export class NodeConnection {
  private socket: WebSocket | null = null;
  /** 允许连：`start` / `resume` 置真，`suspend` / `stop` / 不重连的关闭码置假。 */
  private wanted = false;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private awaitingPong = 0;
  private readonly options: NodeConnectionOptions;

  constructor(options: NodeConnectionOptions) {
    this.options = options;
  }

  get open(): boolean {
    return this.socket !== null && this.socket.readyState === 1;
  }

  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.attempt = 0;
    void this.connect();
  }

  /** 睡眠前：断开、不重连。 */
  suspend(): void {
    this.wanted = false;
    this.clearRetry();
    this.socket?.close(1000, "suspend");
  }

  /** 醒来：立即重连。 */
  resume(): void {
    this.start();
  }

  stop(): void {
    this.suspend();
  }

  send(frame: DesktopNodeUpFrame): boolean {
    if (!this.open || this.socket === null) return false;
    this.socket.send(encodeDesktopNodeFrame(frame));
    return true;
  }

  private async connect(): Promise<void> {
    if (!this.wanted) return;
    this.options.onStatus("connecting");
    const ticket = await this.requestTicket().catch(() => ({ kind: "retry" }) as const);
    if (!this.wanted) return;
    if (ticket.kind === "removed") return this.halt("removed");
    if (ticket.kind === "outdated") return this.halt("outdated");
    if (ticket.kind !== "ticket") return this.scheduleRetry();

    const { credentials } = this.options;
    const origin = new URL(credentials.botOrigin);
    origin.protocol = origin.protocol === "https:" ? "wss:" : "ws:";
    const url = new URL(DESKTOP_NODE_SOCKET_PATH, origin);
    url.searchParams.set("node", credentials.nodeId);
    url.searchParams.set("ticket", ticket.ticket);
    // 最低客户端版本闸（ADR-0319 §6）：WS 握手设不了头，版本走查询参数。
    url.searchParams.set(CLIENT_APP_VERSION_QUERY, this.versionValue());
    const Socket = this.options.WebSocket ?? WebSocket;
    const socket = new Socket(url.toString());
    this.socket = socket;
    socket.addEventListener("open", () => {
      if (this.socket !== socket) return;
      this.attempt = 0;
      this.options.onStatus("online");
      this.startHeartbeat(socket);
      this.options.onOpen();
    });
    socket.addEventListener("message", (event) => {
      if (this.socket !== socket || typeof event.data !== "string") return;
      if (event.data === DESKTOP_NODE_PONG) {
        this.awaitingPong = 0;
        return;
      }
      const frame = decodeDesktopNodeDownFrame(event.data);
      // 未知帧拒收（协议约定），不断开。
      if (frame !== null) this.options.onFrame(frame);
    });
    socket.addEventListener("close", (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.stopHeartbeat();
      const status = CLOSE_STATUS[event.code];
      if (!desktopNodeShouldReconnect(event.code) && status !== undefined) return this.halt(status);
      if (!this.wanted) return this.options.onStatus("offline");
      this.scheduleRetry();
    });
  }

  private async requestTicket(): Promise<
    | { readonly kind: "ticket"; readonly ticket: string }
    | { readonly kind: "removed" | "outdated" | "retry" }
  > {
    const { credentials, signer, appVersion } = this.options;
    const ts = Date.now();
    const nonceBytes = new Uint8Array(16);
    crypto.getRandomValues(nonceBytes);
    const nonce = toBase64Url(nonceBytes);
    const signature = toBase64Url(
      await signer.sign(desktopNodeTicketMessage({ nodeId: credentials.nodeId, ts, nonce })),
    );
    // 线上形状按契约 `desktopNodeTicketEndpoint`（SIG-228）
    const request = desktopNodeTicketEndpoint.request.parse({
      nodeRef: credentials.nodeRef,
      ts,
      nonce,
      signature,
      appVersion,
    });
    const response = await (this.options.fetch ?? fetch)(
      new URL(desktopNodeTicketEndpoint.path, credentials.botOrigin),
      {
        method: desktopNodeTicketEndpoint.method,
        headers: {
          "Content-Type": "application/json",
          [CLIENT_APP_VERSION_HEADER]: this.versionValue(),
        },
        body: JSON.stringify(request),
      },
    );
    if (response.status === desktopNodeTicketEndpoint.status) {
      const parsed = desktopNodeTicketEndpoint.response.safeParse(await response.json());
      return parsed.success ? { kind: "ticket", ticket: parsed.data.ticket } : { kind: "retry" };
    }
    if (response.status === 426) return { kind: "outdated" };
    if (response.status === 401) {
      const body = (await response.json().catch(() => ({}))) as { error?: unknown };
      // 父会话已结束 / 节点已移除：不再重连。其余 401（时钟偏差、nonce 重放）退避重试。
      if (body.error === "NODE_REMOVED") return { kind: "removed" };
    }
    return { kind: "retry" };
  }

  /** `desktop/<App 版本>`：ticket 请求头与 WS 查询参数同值（426 = 版本过低，见 `requestTicket`）。 */
  private versionValue(): string {
    return formatAppVersion({ platform: "desktop", version: this.options.appVersion });
  }

  private halt(status: ConnectionStatus): void {
    this.wanted = false;
    this.clearRetry();
    this.options.onStatus(status);
  }

  private scheduleRetry(): void {
    this.options.onStatus("offline");
    if (!this.wanted || this.retryTimer !== null) return;
    const initial = this.options.initialBackoffMs ?? 1_000;
    const max = this.options.maxBackoffMs ?? 60_000;
    const base = Math.min(max, initial * 2 ** this.attempt);
    // 抖动：0.5–1.0 倍，免得发版后全体节点同一刻重连。
    const delay = base * (0.5 + (this.options.random ?? Math.random)() / 2);
    this.attempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.connect();
    }, delay);
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private startHeartbeat(socket: WebSocket): void {
    this.stopHeartbeat();
    this.awaitingPong = 0;
    this.heartbeatTimer = setInterval(() => {
      if (this.awaitingPong >= 2) {
        socket.close(HEARTBEAT_LOST, "heartbeat lost");
        return;
      }
      this.awaitingPong += 1;
      socket.send(DESKTOP_NODE_PING);
    }, this.options.heartbeatMs ?? 25_000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }
}
