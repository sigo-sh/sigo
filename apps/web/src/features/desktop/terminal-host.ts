import { receiveTerminalHostGreeting } from "@sigo/terminal-host/client";
import type { TerminalHostGreeting } from "@sigo/terminal-host/contract";
import { useSyncExternalStore } from "react";
import { z } from "zod";

import { registerDevHudSection, type DevHudRow } from "../dev-hud/dev-hud-registry.ts";
import type { DesktopWorkbench } from "./desktop-workbench.ts";

// 终端 Host 端口（ADR-0017）：桌面 preload 把主进程交来的 MessagePort 以 `{sigo: "terminal-host-port"}` 消息
// 投到 window。页面每次加载要一条端口，收到 Host 握手后打到开发者工具控制台，
// 并在开发悬浮面板登记「Host」分区；订阅与差分帧由 SIGO-179 起接在
// 这条端口上（经 {@link currentTerminalHost} 取）。
// Host 进程崩溃或退出后主进程先推 `terminal-host-status`（restarting/stopped），再重启并主动补发新端口：
// 新端口握手后替换旧端口（旧端口关掉作废），通知 {@link watchTerminalHost} 的订阅方重连恢复。

export interface TerminalHostConnection {
  readonly port: MessagePort;
  readonly greeting: TerminalHostGreeting;
}

export interface TerminalHostStatus {
  readonly state: "ready" | "restarting" | "unavailable";
  readonly attempt: number;
  readonly nextRetryAt: number | null;
  readonly reason?: string | undefined;
}

const terminalHostProcessStatusSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("running") }),
  z.object({
    state: z.literal("restarting"),
    attempt: z.number().int().nonnegative(),
    nextRetryAt: z.number().finite(),
  }),
  z.object({
    state: z.literal("stopped"),
    attempt: z.number().int().nonnegative(),
    nextRetryAt: z.null(),
  }),
]);

const READY_STATUS: TerminalHostStatus = {
  state: "ready",
  attempt: 0,
  nextRetryAt: null,
};

let connection: TerminalHostConnection | undefined;
let connecting: Promise<TerminalHostConnection> | undefined;
let activeDesktop: DesktopWorkbench | undefined;
let hostStatus: TerminalHostStatus = READY_STATUS;
const watchers = new Set<(connection: TerminalHostConnection) => void>();
const statusListeners = new Set<() => void>();

function updateHostStatus(next: TerminalHostStatus): void {
  if (
    hostStatus.state === next.state &&
    hostStatus.attempt === next.attempt &&
    hostStatus.nextRetryAt === next.nextRetryAt &&
    hostStatus.reason === next.reason
  ) {
    return;
  }
  hostStatus = next;
  for (const listener of statusListeners) listener();
}

function subscribeHostStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

/** 本页桌面终端 Host 子进程的实时健康态（不在桌面壳里时恒为 `ready`）。 */
export function useTerminalHostStatus(): TerminalHostStatus {
  return useSyncExternalStore(
    subscribeHostStatus,
    () => hostStatus,
    () => READY_STATUS,
  );
}

/** 主动向桌面主进程重新请求终端 Host 端口（Host 停止重启或用户点「立即重试」时调用）。 */
export function reconnectTerminalHost(): void {
  if (!activeDesktop) return;
  updateHostStatus({ state: "restarting", attempt: hostStatus.attempt + 1, nextRetryAt: null });
  activeDesktop.terminalHost.connect();
}

/** 本页已接上的终端 Host 端口与握手；还没接上或不在桌面壳里时为 undefined。 */
export function currentTerminalHost(): TerminalHostConnection | undefined {
  return connection;
}

function isPortMessage(event: MessageEvent): boolean {
  const data: unknown = event.data;
  return (
    event.source === window &&
    typeof data === "object" &&
    data !== null &&
    "sigo" in data &&
    data.sigo === "terminal-host-port"
  );
}

/** 握手的一行描述：Host 版本与锁定的 Ghostty 提交，或不可用的原因。 */
export function describeTerminalHost(greeting: TerminalHostGreeting): string {
  if (greeting.kind === "unavailable") return `终端 Host 不可用：${greeting.reason}`;
  const { version, ghostty } = greeting.host;
  return `终端 Host ${version}，Ghostty ${ghostty.version}（${ghostty.commit}），libghostty-vt ${ghostty.libVersion} ${ghostty.optimize}，协议 ${greeting.protocol}`;
}

/** 开发悬浮面板「Host」分区的行：Host 版本与锁定的 Ghostty，或不可用的原因。 */
export function terminalHostDevHudRows(greeting: TerminalHostGreeting): readonly DevHudRow[] {
  if (greeting.kind === "unavailable")
    return [{ label: "版本", value: `不可用：${greeting.reason}` }];
  const { version, ghostty } = greeting.host;
  return [
    {
      label: "版本",
      value: `${version} · Ghostty ${ghostty.version}（${ghostty.commit.slice(0, 8)}）`,
    },
  ];
}

function registerTerminalHostDevHud(): void {
  registerDevHudSection({
    id: "host",
    title: "Host",
    order: 0,
    rows: () => {
      const current = currentTerminalHost();
      return current ? terminalHostDevHudRows(current.greeting) : [];
    },
  });
}

/**
 * 等本页的终端 Host 端口接上（握手到达）；不在桌面壳里（从没开始接）时立即给 undefined。
 * 页面一加载就打开的窗格可能早于握手，走 Host 路径前先等它（SIGO-179）。
 */
export function terminalHostReady(): Promise<TerminalHostConnection | undefined> {
  return connecting ?? Promise.resolve(undefined);
}

/**
 * 端口换了（Host 进程重启后主进程补发的新端口握手到达）时回调；页面首次接上不算。返回取消订阅。
 * 旧端口在回调前已经关掉：它上面的订阅、接管与没拿到结果的输入都作废，订阅方在新端口上重来。
 */
export function watchTerminalHost(
  listener: (connection: TerminalHostConnection) => void,
): () => void {
  watchers.add(listener);
  return () => watchers.delete(listener);
}

/**
 * 向桌面要一条终端 Host 端口并等握手。只在桌面壳里、页面启动时调用一次；之后主进程补发的端口
 * （Host 进程重启）也由这里接收，替换当前端口并通知 {@link watchTerminalHost}。
 */
export function connectTerminalHost(desktop: DesktopWorkbench): Promise<TerminalHostConnection> {
  activeDesktop = desktop;
  desktop.terminalHost.onStatusChange?.((raw) => {
    const parsed = terminalHostProcessStatusSchema.safeParse(raw);
    if (!parsed.success) return;
    if (parsed.data.state === "restarting") {
      updateHostStatus({
        state: "restarting",
        attempt: parsed.data.attempt,
        nextRetryAt: parsed.data.nextRetryAt,
      });
      return;
    }
    if (parsed.data.state === "stopped") {
      updateHostStatus({
        state: "unavailable",
        attempt: parsed.data.attempt,
        nextRetryAt: null,
        reason: "终端 Host 多次重启未恢复，请点击重试。",
      });
    }
  });
  connecting = new Promise((resolve) => {
    // 端口的先后：握手期间又来了更新的端口，这条握手完也不再采用。
    let latest = 0;
    window.addEventListener("message", (event: MessageEvent) => {
      const [port] = event.ports;
      if (!isPortMessage(event) || !port) return;
      const order = ++latest;
      void receiveTerminalHostGreeting(port).then((greeting) => {
        if (order !== latest) return port.close();
        const previous = connection;
        connection = { port, greeting };
        registerTerminalHostDevHud();
        if (greeting.kind === "hello") {
          console.info(describeTerminalHost(greeting));
          updateHostStatus(READY_STATUS);
        } else {
          console.warn(describeTerminalHost(greeting));
          updateHostStatus({
            state: "unavailable",
            attempt: 0,
            nextRetryAt: null,
            reason: greeting.reason,
          });
        }
        if (!previous) return resolve(connection);
        previous.port.close();
        for (const watcher of watchers) watcher(connection);
      });
    });
    desktop.terminalHost.connect();
  });
  return connecting;
}
