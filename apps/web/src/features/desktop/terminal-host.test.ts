import type { TerminalHostGreeting } from "@sigo/terminal-host/contract";
import { describe, expect, it, vi } from "vitest";

import { readDevHudSections } from "../dev-hud/dev-hud-registry.ts";
import type { DesktopWorkbench } from "./desktop-workbench.ts";
import {
  connectTerminalHost,
  currentTerminalHost,
  terminalHostDevHudRows,
  watchTerminalHost,
  type TerminalHostConnection,
} from "./terminal-host.ts";

const hello: TerminalHostGreeting = {
  kind: "hello",
  protocol: 1,
  host: {
    version: "0.1.0",
    ghostty: {
      version: "1.3.2-dev",
      commit: "1e5cdb865807abc990181efb8ebfa9122955cce2",
      libVersion: "0.1.0-dev",
      optimize: "ReleaseFast",
    },
  },
};

vi.mock("@sigo/terminal-host/client", () => ({
  receiveTerminalHostGreeting: () => Promise.resolve(hello),
}));

describe("终端 Host 在开发悬浮面板里的一行", () => {
  it("握手成功时显示 Host 版本与锁定的 Ghostty 提交", () => {
    expect(terminalHostDevHudRows(hello)).toEqual([
      { label: "版本", value: "0.1.0 · Ghostty 1.3.2-dev（1e5cdb86）" },
    ]);
  });

  it("Host 不可用时显示原因", () => {
    expect(terminalHostDevHudRows({ kind: "unavailable", reason: "没有预编译包" })).toEqual([
      { label: "版本", value: "不可用：没有预编译包" },
    ]);
  });

  it("握手前不登记，握手后面板第一个分区就是 Host 版本", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    expect(readDevHudSections().some((section) => section.id === "host")).toBe(false);

    // jsdom 没有 MessagePort：用带同样字段的普通事件模拟 preload 投来的端口消息。
    const port = fakePort();
    const desktop = {
      terminalHost: { connect: () => deliverPort(port) },
    } as unknown as DesktopWorkbench;
    await connectTerminalHost(desktop);

    expect(readDevHudSections()[0]).toEqual({
      id: "host",
      title: "Host",
      rows: [{ label: "版本", value: "0.1.0 · Ghostty 1.3.2-dev（1e5cdb86）" }],
    });
  });

  it("Host 进程重启后主进程补发的端口替换旧端口：旧端口关闭，订阅方收到新连接", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const previous = currentTerminalHost();
    expect(previous).toBeDefined();
    const replaced: TerminalHostConnection[] = [];
    const unwatch = watchTerminalHost((connection) => replaced.push(connection));

    const next = fakePort();
    deliverPort(next);
    await vi.waitFor(() => expect(replaced).toHaveLength(1));
    expect(replaced[0]?.port).toBe(next);
    expect(currentTerminalHost()?.port).toBe(next);
    expect(previous?.port.close).toHaveBeenCalled();

    unwatch();
    deliverPort(fakePort());
    await vi.waitFor(() => expect(currentTerminalHost()?.port).not.toBe(next));
    expect(replaced).toHaveLength(1);
  });
});

/** jsdom 没有 MessagePort：带 close 的替身。 */
function fakePort(): MessagePort {
  return { close: vi.fn() } as unknown as MessagePort;
}

/** 模拟 preload 投来的端口消息（用带同样字段的普通事件）。 */
function deliverPort(port: MessagePort) {
  window.dispatchEvent(
    Object.assign(new Event("message"), {
      source: window,
      data: { sigo: "terminal-host-port" },
      ports: [port],
    }),
  );
}
