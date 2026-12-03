import { describe, expect, it, vi } from "vitest";

import {
  TERMINAL_HOST_RESTART,
  TerminalHostSupervisor,
  type TerminalHostChild,
} from "../src/terminal-host-supervisor.ts";

// 终端 Host 进程的监管（P5）：Host 崩溃或退出后自动重启（退避、次数上限），起来后给已开窗口重新交接端口；
// 退出 App 时不重启。Electron 的 utilityProcess 与 MessageChannelMain 用替身代替。

interface FakeChild extends TerminalHostChild<string, string> {
  readonly ports: string[];
  spawn(): void;
  exit(code: number): void;
  killed: boolean;
}

function harness() {
  const children: FakeChild[] = [];
  const delivered: [string, string][] = [];
  const alive = new Set<string>();
  let channels = 0;
  let clock = 0;
  const supervisor = new TerminalHostSupervisor<string, string>({
    fork() {
      const spawnListeners: (() => void)[] = [];
      const exitListeners: ((code: number) => void)[] = [];
      const child: FakeChild = {
        ports: [],
        killed: false,
        connect: (port) => child.ports.push(port),
        kill() {
          child.killed = true;
          child.exit(0);
        },
        onSpawn: (listener) => spawnListeners.push(listener),
        onExit: (listener) => exitListeners.push(listener),
        spawn: () => spawnListeners.forEach((listener) => listener()),
        exit: (code) => exitListeners.forEach((listener) => listener(code)),
      };
      children.push(child);
      return child;
    },
    channel() {
      channels++;
      return { host: `host-${channels}`, renderer: `renderer-${channels}` };
    },
    deliver: (target, port) => delivered.push([target, port]),
    alive: (target) => alive.has(target),
    now: () => clock,
    log: () => {},
  });
  return {
    supervisor,
    children,
    delivered,
    alive,
    advance(ms: number) {
      clock += ms;
      vi.advanceTimersByTime(ms);
    },
  };
}

describe("终端 Host 进程监管", () => {
  it("窗口要端口时按需启动 Host，进程起来后交接一对端口", () => {
    vi.useFakeTimers();
    const { supervisor, children, delivered, alive } = harness();
    alive.add("window");
    supervisor.connect("window");
    expect(children).toHaveLength(1);
    expect(delivered).toEqual([]);
    children[0]!.spawn();
    expect(children[0]!.ports).toEqual(["host-1"]);
    expect(delivered).toEqual([["window", "renderer-1"]]);
    // 已在运行时直接交接。
    supervisor.connect("window");
    expect(children).toHaveLength(1);
    expect(delivered.at(-1)).toEqual(["window", "renderer-2"]);
    vi.useRealTimers();
  });

  it("Host 意外退出后退避重启，起来后给所有已开窗口重新交接端口", () => {
    vi.useFakeTimers();
    const { supervisor, children, delivered, alive, advance } = harness();
    alive.add("a").add("b");
    supervisor.connect("a");
    supervisor.connect("b");
    children[0]!.spawn();
    delivered.length = 0;

    children[0]!.exit(9);
    // 退避期间不重启。
    advance(TERMINAL_HOST_RESTART.baseDelayMs - 1);
    expect(children).toHaveLength(1);
    advance(1);
    expect(children).toHaveLength(2);
    // 进程起来之前不交接（否则端口落在还没起来的进程上）。
    expect(delivered).toEqual([]);
    children[1]!.spawn();
    expect(delivered.map(([target]) => target).sort()).toEqual(["a", "b"]);
    expect(children[1]!.ports).toHaveLength(2);
    vi.useRealTimers();
  });

  it("已关的窗口不再交接；没有窗口时不重启，等下次要端口", () => {
    vi.useFakeTimers();
    const { supervisor, children, delivered, alive, advance } = harness();
    alive.add("a");
    supervisor.connect("a");
    children[0]!.spawn();
    alive.delete("a");
    children[0]!.exit(1);
    advance(60_000);
    expect(children).toHaveLength(1);
    alive.add("c");
    supervisor.connect("c");
    expect(children).toHaveLength(2);
    children[1]!.spawn();
    expect(delivered.at(-1)).toEqual(["c", "renderer-2"]);
    vi.useRealTimers();
  });

  it("连续崩溃时退避加倍，到上限后停止重启；下次窗口要端口时再试", () => {
    vi.useFakeTimers();
    const { supervisor, children, alive, advance } = harness();
    alive.add("a");
    supervisor.connect("a");
    const delays: number[] = [];
    for (let attempt = 0; attempt < TERMINAL_HOST_RESTART.maxAttempts; attempt++) {
      const before = children.length;
      children.at(-1)!.spawn();
      children.at(-1)!.exit(1);
      let waited = 0;
      while (children.length === before) {
        advance(50);
        waited += 50;
      }
      delays.push(waited);
    }
    expect(delays[0]).toBe(TERMINAL_HOST_RESTART.baseDelayMs);
    for (let index = 1; index < delays.length; index++)
      expect(delays[index]).toBeGreaterThanOrEqual(delays[index - 1]!);
    expect(Math.max(...delays)).toBeLessThanOrEqual(TERMINAL_HOST_RESTART.maxDelayMs);
    // 再崩一次：不再重启。
    const total = children.length;
    children.at(-1)!.spawn();
    children.at(-1)!.exit(1);
    advance(10 * TERMINAL_HOST_RESTART.maxDelayMs);
    expect(children).toHaveLength(total);
    // 页面重载再要端口：重新起。
    supervisor.connect("a");
    expect(children).toHaveLength(total + 1);
    vi.useRealTimers();
  });

  it("稳定运行一段时间后再崩溃，退避从头算", () => {
    vi.useFakeTimers();
    const { supervisor, children, alive, advance } = harness();
    alive.add("a");
    supervisor.connect("a");
    children[0]!.spawn();
    children[0]!.exit(1);
    advance(TERMINAL_HOST_RESTART.baseDelayMs);
    children[1]!.spawn();
    advance(TERMINAL_HOST_RESTART.stableMs);
    children[1]!.exit(1);
    advance(TERMINAL_HOST_RESTART.baseDelayMs);
    expect(children).toHaveLength(3);
    vi.useRealTimers();
  });

  it("退出 App 时结束 Host，之后不重启", () => {
    vi.useFakeTimers();
    const { supervisor, children, alive, advance } = harness();
    alive.add("a");
    supervisor.connect("a");
    children[0]!.spawn();
    supervisor.stop();
    expect(children[0]!.killed).toBe(true);
    advance(60_000);
    expect(children).toHaveLength(1);
    vi.useRealTimers();
  });

  it("退避等待中退出 App：取消待定的重启", () => {
    vi.useFakeTimers();
    const { supervisor, children, alive, advance } = harness();
    alive.add("a");
    supervisor.connect("a");
    children[0]!.spawn();
    children[0]!.exit(1);
    supervisor.stop();
    advance(60_000);
    expect(children).toHaveLength(1);
    vi.useRealTimers();
  });

  it("Host 退出、重启和停止重启时同步推送进程生命周期状态", () => {
    vi.useFakeTimers();
    const states: unknown[] = [];
    let wall = 10_000;
    const children: FakeChild[] = [];
    const alive = new Set<string>(["a"]);
    const supervisor = new TerminalHostSupervisor<string, string>({
      fork() {
        const spawnListeners: (() => void)[] = [];
        const exitListeners: ((code: number) => void)[] = [];
        const child: FakeChild = {
          ports: [],
          killed: false,
          connect: (port) => child.ports.push(port),
          kill: () => {
            child.killed = true;
            child.exit(0);
          },
          onSpawn: (listener) => spawnListeners.push(listener),
          onExit: (listener) => exitListeners.push(listener),
          spawn: () => spawnListeners.forEach((listener) => listener()),
          exit: (code) => exitListeners.forEach((listener) => listener(code)),
        };
        children.push(child);
        return child;
      },
      channel: () => ({ host: "h", renderer: "r" }),
      deliver: () => {},
      alive: (target) => alive.has(target),
      now: () => wall,
      wallNow: () => wall,
      baseDelayMs: 500,
      onStateChange: (state) => states.push(state),
      log: () => {},
    });

    supervisor.connect("a");
    children[0]!.spawn();
    expect(states.at(-1)).toEqual({ state: "running" });

    children[0]!.exit(9);
    expect(states.at(-1)).toEqual({ state: "restarting", attempt: 1, nextRetryAt: 10_500 });

    wall += 500;
    vi.advanceTimersByTime(500);
    children[1]!.spawn();
    expect(states.at(-1)).toEqual({ state: "running" });

    // 连续崩溃直至耗尽 maxAttempts 后进入 stopped。
    for (let i = 1; i < TERMINAL_HOST_RESTART.maxAttempts; i++) {
      children.at(-1)!.exit(1);
      wall += 10_000;
      vi.advanceTimersByTime(10_000);
      children.at(-1)!.spawn();
    }
    children.at(-1)!.exit(1);
    expect(states.at(-1)).toEqual({
      state: "stopped",
      attempt: TERMINAL_HOST_RESTART.maxAttempts,
      nextRetryAt: null,
    });
    vi.useRealTimers();
  });
});
