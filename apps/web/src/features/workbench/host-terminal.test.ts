import type { TerminalHostGreeting } from "@sigo/terminal-host/contract";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TerminalHostConnection } from "../desktop/terminal-host.ts";
import { terminalRoute } from "./host-terminal.ts";

// 终端只走 Host（SIGO-183 / 189 / 187）：桌面本机走桌面的 Host，浏览器与经中继的电脑走 Companion 内嵌 Host 的
// 远程通道；打不开时报「终端 Host 不可用」，不再退回 Companion 带输出的流（渲染端已没有本地 VT）。

const hello: TerminalHostGreeting = {
  kind: "hello",
  protocol: 2,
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

let desktop: TerminalHostConnection | undefined;
vi.mock("../desktop/terminal-host.ts", () => ({
  terminalHostReady: () => Promise.resolve(desktop),
}));

beforeEach(() => {
  desktop = undefined;
  localStorage.clear();
});

describe("终端查看路径", () => {
  const remotePort = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    start: () => undefined,
    postMessage: () => undefined,
  };

  it("浏览器里打开本机工作台（不在桌面壳）：走远程 Host 通道；打不开时报终端 Host 不可用", async () => {
    expect((await terminalRoute(true, async () => remotePort)).kind).toBe("host");
    expect((await terminalRoute(true, async () => undefined)).kind).toBe("unavailable");
    expect((await terminalRoute(true)).kind).toBe("unavailable");
  });

  it("尺寸通知到达后保留镜像和光标，整屏快照才提交新网格", async () => {
    const events = new EventTarget();
    const postMessage = vi.fn();
    const route = await terminalRoute(false, async () =>
      Object.assign(events, { postMessage, start() {} }),
    );
    if (route.kind !== "host") throw new Error("未连接 Host");
    const frame = vi.fn();
    const completions: (() => void)[] = [];
    const { mirror, subscription } = route.route.observe(
      { coreId: "core", address: "t1" },
      {
        frame,
        prepareGrid(_frame, _snapshot, commit) {
          if (!frame.mock.calls.length) return false;
          completions.push(commit);
          return true;
        },
        history() {},
        end() {},
      },
    );
    const id = postMessage.mock.calls[0]?.[0].id;
    const send = (bytes: number[]) =>
      events.dispatchEvent(
        new MessageEvent("message", {
          data: { kind: "frame", id, frame: Uint8Array.from(bytes).buffer },
        }),
      );
    const snapshot = (cols: number) => [
      1,
      1,
      cols,
      0,
      1,
      0,
      0,
      0,
      0,
      cols - 1,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      0,
      0,
    ];
    send(snapshot(3));
    expect(mirror.getDimensions()).toEqual({ cols: 3, rows: 1 });
    send([1, 3, 6, 0, 1, 0, 0, 0]);
    expect(mirror.getDimensions()).toEqual({ cols: 3, rows: 1 });
    send(snapshot(6));
    expect(mirror.getDimensions()).toEqual({ cols: 3, rows: 1 });
    expect(mirror.getCursor().x).toBe(2);
    send([1, 3, 3, 0, 1, 0, 0, 0]);
    send(snapshot(3));
    expect(completions).toHaveLength(2);
    completions[1]!();
    completions[0]!();
    expect(mirror.getDimensions()).toEqual({ cols: 3, rows: 1 });
    expect(frame).toHaveBeenCalledTimes(2);
    send([1, 3, 6, 0, 1, 0, 0, 0]);
    send(snapshot(6));
    completions[2]!();
    expect(mirror.getDimensions()).toEqual({ cols: 6, rows: 1 });
    expect(mirror.getCursor().x).toBe(5);
    // 热场景恢复仍需快照同步模式。同尺寸时直接推进镜像和 Worker，不再分配候选画布。
    subscription.pause();
    subscription.resume();
    const delta = snapshot(6);
    delta[1] = 2;
    const calls = frame.mock.calls.length;
    send(delta);
    expect(frame).toHaveBeenCalledTimes(calls);
    send(snapshot(6));
    expect(frame).toHaveBeenCalledTimes(calls + 1);
    expect(frame.mock.lastCall?.at(-1)).toBe(false);
    expect(completions).toHaveLength(3);
    subscription();
  });

  it("桌面里经中继打开账号下另一台电脑：不用桌面的 Host，走远程 Host 通道", async () => {
    desktop = { port: {} as MessagePort, greeting: hello };
    let opened = 0;
    const route = await terminalRoute(false, async () => {
      opened++;
      return remotePort;
    });
    expect(route.kind).toBe("host");
    expect(opened).toBe(1);
    expect((await terminalRoute(false, async () => undefined)).kind).toBe("unavailable");
  });

  it("桌面本机、Host 握手成功：不需要任何开关就走 Host", async () => {
    desktop = { port: {} as MessagePort, greeting: hello };
    expect((await terminalRoute(true)).kind).toBe("host");
  });

  it("桌面本机、Host 不可用：报原因，不回退到经主进程转发输出的旧链路", async () => {
    desktop = {
      port: {} as MessagePort,
      greeting: { kind: "unavailable", reason: "没有预编译包" },
    };
    expect(await terminalRoute(true)).toEqual({ kind: "unavailable", reason: "没有预编译包" });
  });
});
