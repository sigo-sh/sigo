import { receiveTerminalHostGreeting } from "@sigo/terminal-host/client";
import type { TerminalHostGreeting } from "@sigo/terminal-host/contract";

import { registerDevHudSection, type DevHudRow } from "../dev-hud/dev-hud-registry.ts";
import type { DesktopWorkbench } from "./desktop-workbench.ts";

// 终端 Host 端口（ADR-0017）：桌面 preload 把主进程交来的 MessagePort 以 `{sigo: "terminal-host-port"}` 消息
// 投到 window。页面每次加载要一条端口，收到 Host 握手后打到开发者工具控制台，
// 并在开发悬浮面板登记「Host」分区；订阅与差分帧由 SIGO-179 起接在
// 这条端口上（经 {@link currentTerminalHost} 取）。

export interface TerminalHostConnection {
  readonly port: MessagePort;
  readonly greeting: TerminalHostGreeting;
}

let connection: TerminalHostConnection | undefined;
let connecting: Promise<TerminalHostConnection> | undefined;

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

/** 向桌面要一条终端 Host 端口并等握手。只在桌面壳里、页面启动时调用一次。 */
export function connectTerminalHost(desktop: DesktopWorkbench): Promise<TerminalHostConnection> {
  connecting = new Promise((resolve) => {
    const onMessage = (event: MessageEvent) => {
      const [port] = event.ports;
      if (!isPortMessage(event) || !port) return;
      window.removeEventListener("message", onMessage);
      void receiveTerminalHostGreeting(port).then((greeting) => {
        connection = { port, greeting };
        registerTerminalHostDevHud();
        if (greeting.kind === "hello") console.info(describeTerminalHost(greeting));
        else console.warn(describeTerminalHost(greeting));
        resolve(connection);
      });
    };
    window.addEventListener("message", onMessage);
    desktop.terminalHost.connect();
  });
  return connecting;
}
