import {
  TERMINAL_HOST_PROTOCOL,
  terminalHostRequestSchema,
  type TerminalHostGreeting,
  type TerminalHostMessage,
} from "./contract.ts";
import type { LoadedTerminalHost, NativeObservation } from "./native.ts";

/**
 * Host 一侧的端口：Electron utilityProcess 里的 `MessagePortMain`（EventEmitter，`message` 事件给 `{ data }`），
 * 测试里用同形的适配器包 Node 的 `MessagePort`。只用到这些成员。
 */
export interface TerminalHostPort {
  postMessage(message: unknown): void;
  start(): void;
  on(event: "message", listener: (event: { data: unknown }) => void): unknown;
  on(event: "close", listener: () => void): unknown;
}

export interface ServeOptions {
  /**
   * 这一刻可连的本机 core socket（按「HC_SOCKET → 保存的选择 → 本机扫描」，由装配方给）。每次订阅时解析，
   * Host 依次连接、按 core id 取对的那个。
   */
  sockets?: () => Promise<readonly string[]>;
}

/** 原生帧可能是池化 Buffer 的一段：拷成恰好大小的 ArrayBuffer 再发（MessagePortMain 只能转移端口，帧按值克隆）。 */
function ownBuffer(frame: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(frame.byteLength);
  new Uint8Array(copy).set(frame);
  return copy;
}

/**
 * 接管一条渲染端端口（每个窗口一条，主进程开窗时经 preload 交给渲染端，之后不再经手）。
 * 先发握手：Host 与 Ghostty 版本，或原生模块不可用的原因。之后按渲染端的订阅请求接 core、推差分帧；
 * 端口关闭（页面重载、窗口关闭）时取消这条端口上的全部订阅。
 */
export function serveTerminalHostPort(
  port: TerminalHostPort,
  host: LoadedTerminalHost,
  { sockets = () => Promise.resolve([]) }: ServeOptions = {},
): void {
  const greeting: TerminalHostGreeting =
    host.kind === "loaded"
      ? { kind: "hello", protocol: TERMINAL_HOST_PROTOCOL, host: host.info }
      : { kind: "unavailable", reason: host.reason };
  // 解析 socket 期间是只有 close 的占位：这时来的接管请求不执行，输入报 unsent。
  const observations = new Map<string, NativeObservation | { close(): void }>();
  let closed = false;
  const send = (message: TerminalHostMessage) => {
    if (!closed) port.postMessage(message);
  };

  async function subscribe(id: string, coreId: string, address: string) {
    if (host.kind !== "loaded") return send({ kind: "end", id, reason: "unavailable" });
    // 解析 socket 期间先占住 id：重复订阅不重复连，期间取消也作数。
    let cancelled = false;
    const placeholder = { close: () => (cancelled = true) };
    observations.set(id, placeholder);
    const paths = await sockets().catch(() => []);
    if (closed) return;
    if (cancelled || observations.get(id) !== placeholder) {
      if (observations.get(id) === placeholder) observations.delete(id);
      return send({ kind: "end", id, reason: "cancelled" });
    }
    const observation = host.native.observeTerminal(paths, coreId, address, (event) => {
      switch (event.kind) {
        case "frame":
          return send({ kind: "frame", id, frame: ownBuffer(event.frame) });
        case "control":
          return send({
            kind: "control",
            id,
            state: event.state,
            ...(event.automaticInput !== undefined && { automaticInput: event.automaticInput }),
          });
        case "written":
          return send({ kind: "written", id, seq: event.seq, at: event.at });
        case "unsent":
          return send({ kind: "unsent", id, seq: event.seq });
        case "end":
          if (observations.get(id) === observation) observations.delete(id);
          return send({ kind: "end", id, reason: event.reason });
      }
    });
    observations.set(id, observation);
  }

  port.on("message", ({ data }) => {
    const request = terminalHostRequestSchema.safeParse(data);
    // 不合规的请求不回：端口上只有本页这一个对端，回错误码没人能处理。
    if (!request.success) return;
    const { data: message } = request;
    if (message.kind === "subscribe") {
      const { id, coreId, address } = message;
      if (!observations.has(id)) void subscribe(id, coreId, address);
      return;
    }
    const observation = observations.get(message.id);
    if (message.kind === "unsubscribe") return observation?.close();
    // 输入与接管（SIGO-180）：按到达顺序原样交给原生订阅，写在它那条 core 连接上。
    if (!observation || !("take" in observation)) {
      if (message.kind === "input") send({ kind: "unsent", id: message.id, seq: message.seq });
      return;
    }
    switch (message.kind) {
      case "take":
        return observation.take(message.cols, message.rows);
      case "input":
        return observation.input(message.seq, new Uint8Array(message.data));
      case "resize":
        return observation.resize(message.cols, message.rows);
      case "focus":
        return observation.focus(message.focused);
      case "release":
        return observation.release();
    }
  });
  port.on("close", () => {
    closed = true;
    for (const observation of observations.values()) observation.close();
    observations.clear();
  });
  port.start();
  port.postMessage(greeting);
}

/** 主进程发给 Host 进程的消息：`connect` 附带一条渲染端端口（每开一个窗口、每次渲染端重载各一条）。 */
export interface TerminalHostConnectMessage {
  readonly kind: "connect";
}

/**
 * Host 进程的父端口：Electron utilityProcess 里的 `process.parentPort`。事件里的 `ports` 是主进程随
 * 消息转来的 `MessagePortMain`。
 */
export interface TerminalHostParent {
  on(
    event: "message",
    listener: (message: { data: unknown; ports: readonly TerminalHostPort[] }) => void,
  ): unknown;
}

function isConnect(data: unknown): data is TerminalHostConnectMessage {
  return typeof data === "object" && data !== null && "kind" in data && data.kind === "connect";
}

/**
 * Host 进程的入口逻辑：主进程每转来一条 `connect` 端口就接管它（{@link serveTerminalHostPort}）。
 * 主进程只在开窗时交接端口，之后的数据都在端口上直达渲染端，不经主进程。
 */
export function serveTerminalHostConnections(
  parent: TerminalHostParent,
  host: LoadedTerminalHost,
  options: ServeOptions = {},
): void {
  parent.on("message", ({ data, ports }) => {
    const [port] = ports;
    if (isConnect(data) && port) serveTerminalHostPort(port, host, options);
  });
}
