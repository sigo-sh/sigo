import { TERMINAL_HOST_PROTOCOL, type TerminalHostGreeting } from "./contract.ts";
import type { LoadedTerminalHost } from "./native.ts";

/**
 * Host 一侧的端口：Electron utilityProcess 里的 `MessagePortMain`，测试里是 Node 的 `MessagePort`。
 * 只用到两者共有的部分。
 */
export interface TerminalHostPort {
  postMessage(message: unknown): void;
  start(): void;
}

/**
 * 接管一条渲染端端口（每个窗口一条，主进程开窗时经 preload 交给渲染端，之后不再经手）。
 * 先发握手：Host 与 Ghostty 版本，或原生模块不可用的原因。订阅、输入与差分帧由 SIGO-179 起接在这条端口上。
 */
export function serveTerminalHostPort(port: TerminalHostPort, host: LoadedTerminalHost): void {
  const greeting: TerminalHostGreeting =
    host.kind === "loaded"
      ? { kind: "hello", protocol: TERMINAL_HOST_PROTOCOL, host: host.info }
      : { kind: "unavailable", reason: host.reason };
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
): void {
  parent.on("message", ({ data, ports }) => {
    const [port] = ports;
    if (isConnect(data) && port) serveTerminalHostPort(port, host);
  });
}
