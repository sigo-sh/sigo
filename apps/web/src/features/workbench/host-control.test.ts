import { MessageChannel } from "node:worker_threads";

import type { TerminalKeyEvent, TerminalMouseEvent } from "@sigo/terminal-host/client";
import { subscribeTerminal, type TerminalSubscription } from "@sigo/terminal-host/client";
import type { ScreenControlVersion } from "@sigo/terminal-host/client";
import { terminalHostRequestSchema, type TerminalHostRequest } from "@sigo/terminal-host/contract";
import type { TerminalPrediction } from "@sigo/terminal-view";
import type { TerminalControlEvent } from "@sigo/terminals/contract";
import { describe, expect, it, vi } from "vitest";

import { createLatencyTracer } from "../dev-hud/latency-trace.ts";
import { HostInput } from "./host-control.ts";
import { LocalEcho, type LocalEchoScreen } from "./local-echo.ts";

const OLD = "00000000-0000-4000-8000-000000000001";
const NEW = "00000000-0000-4000-8000-000000000002";
const STREAM = "00000000-0000-4000-8000-0000000000aa";

/** 替身订阅：记下端口上发了什么（按顺序），输入序号从 0 递增。 */
function fakeSubscription() {
  const sent: unknown[][] = [];
  let seq = 0;
  let requestId = 0;
  const subscription: TerminalSubscription = Object.assign(() => sent.push(["stop"]), {
    pause: () => sent.push(["pause"]),
    resume: () => sent.push(["resume"]),
    requestHistory: () => undefined,
    take: ({ cols, rows }: { cols: number; rows: number }, screen?: ScreenControlVersion) => {
      sent.push(["take", cols, rows]);
      return screen ? ++requestId : undefined;
    },
    input: (bytes: Uint8Array) => {
      sent.push(["input", new TextDecoder().decode(bytes)]);
      return seq++;
    },
    guardedPaste: (bytes: Uint8Array, bracketed: boolean) => {
      sent.push(["guarded-paste", new TextDecoder().decode(bytes), bracketed]);
      return seq++;
    },
    key: (event: TerminalKeyEvent) => {
      sent.push(["key", event.code, event.action]);
      return seq++;
    },
    mouse: (event: TerminalMouseEvent) => {
      sent.push(["mouse", event.action, event.button]);
      return seq++;
    },
    resize: ({ cols, rows }: { cols: number; rows: number }) => sent.push(["resize", cols, rows]),
    focus: (focused: boolean) => sent.push(["focus", focused]),
    release: () => sent.push(["release"]),
    select: () => Promise.resolve(null),
    search: () => Promise.resolve(null),
    cell: (width: number, height: number) => sent.push(["cell", width, height]),
  });
  return { subscription, sent };
}

function setup() {
  const { subscription, sent } = fakeSubscription();
  const tracer = createLatencyTracer({ enabled: true });
  const results: string[] = [];
  const input = new HostInput(subscription, tracer, {
    accepted: (value) => results.push(`ok:${value}`),
    unsent: (value) => results.push(`unsent:${value}`),
    unknown: (value) => results.push(`unknown:${value}`),
    pasteFailed: (result) => results.push(`paste:${result}`),
    controlLost() {},
  });
  return { input, sent, tracer, results };
}

function event(owner: TerminalControlEvent["owner"], generation: string): TerminalControlEvent {
  return owner === "other"
    ? { kind: "control", streamId: STREAM, generation, owner, holder: { kind: "computer" } }
    : { kind: "control", streamId: STREAM, generation, owner };
}

describe("Host 路径上的输入与接管", () => {
  it("同机 Ctrl+V 在排队期间换了路由时不写入新的 Host", () => {
    const { input, sent, results } = setup();
    const event = { key: { action: "press", code: "KeyC", mods: 2, unshifted: 118 } } as const;
    input.sendEvent({ ...event, routeCurrent: () => false }, "");
    input.sendEvent({ ...event, routeCurrent: () => true }, "");
    expect(sent).toEqual([["key", "KeyC", "press"]]);
    expect(results).toEqual(["unsent:"]);
  });

  it("图片路径的写入回执丢失只提示一次结果未知，不重发", () => {
    const { input, sent, results } = setup();
    vi.useFakeTimers();
    try {
      input.take({ cols: 80, rows: 24 }, OLD);
      input.send("'/tmp/截图 样本.png'", undefined, "bracketed");
      vi.advanceTimersByTime(15_000);
      input.onWritten(0, performance.timeOrigin + performance.now());
      expect(sent).toEqual([
        ["take", 80, 24],
        ["guarded-paste", "'/tmp/截图 样本.png'", true],
      ]);
      expect(results).toEqual(["paste:unknown"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("接管与这次按键连着上端口，不等回执；结果按序号对上原文", () => {
    const { input, sent, results } = setup();
    expect(input.canWrite()).toBe(false);
    input.take({ cols: 100, rows: 30 }, OLD);
    expect(input.canWrite()).toBe(true);
    expect(input.send("y")).toBe(1);
    expect(input.send("你好\r")).toBe(7);
    expect(sent).toEqual([
      ["take", 100, 30],
      ["input", "y"],
      ["input", "你好\r"],
    ]);
    input.onUnsent(1);
    input.onWritten(0, performance.timeOrigin + 1);
    // 同一序号的重复结果不再报。
    input.onWritten(0, performance.timeOrigin + 2);
    expect(results).toEqual(["unsent:你好\r", "ok:y"]);
  });

  it("旧请求的超时只结算旧输入，写入回执必须匹配当前输入的请求 ID", async () => {
    vi.useFakeTimers();
    try {
      const { input, sent, results } = setup();
      const grid = { cols: 80, rows: 24 };
      const version = { streamId: STREAM, generation: OLD, visibilityRevision: 1 };
      const signal = new AbortController().signal;
      const first = input.takeScreen(grid, version, signal);
      input.onScreenTake(1, { status: 200, generation: NEW, receipt: OLD });
      await first;
      input.send("x");
      input.release();
      vi.advanceTimersByTime(500);
      const next = input.takeScreen(grid, { ...version, generation: NEW }, signal);
      input.onScreenTake(2, { status: 200, generation: NEW, receipt: OLD });
      await next;
      input.send("y");
      input.onWritten(1, performance.timeOrigin, 1);
      vi.advanceTimersByTime(9_500);
      expect(results).toEqual(["unknown:x"]);
      expect(input.canWrite()).toBe(true);
      expect(sent.filter(([kind]) => kind === "release")).toHaveLength(1);
      input.onWritten(1, performance.timeOrigin, 2);
      expect(results).toEqual(["unknown:x", "ok:y"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("一次往返内连续按下和松开 40 个键后，仍可提交回车", async () => {
    const { input, sent, results } = setup();
    const take = input.takeScreen(
      { cols: 80, rows: 24 },
      { streamId: STREAM, generation: OLD, visibilityRevision: 1 },
      new AbortController().signal,
    );
    input.onScreenTake(1, { status: 200, generation: NEW, receipt: OLD });
    await take;
    for (let index = 0; index < 40; index++) {
      input.sendEvent({ key: { action: "press", code: "KeyX", mods: 0, text: "x" } }, "x");
      input.sendEvent({ key: { action: "release", code: "KeyX", mods: 0 } }, "");
    }
    input.sendEvent({ key: { action: "press", code: "Enter", mods: 0 } }, "\r");
    expect(sent.at(-1)).toEqual(["key", "Enter", "press"]);
    expect(sent).toHaveLength(82);
    expect(results).toEqual([]);
    for (let seq = 0; seq <= 80; seq++) input.onWritten(seq, performance.timeOrigin, 1);
  });

  it("语义化按键与鼠标（SIGO-186）交给 Host 编码，与文本共用序号；结果按序号对上提示用的原文", () => {
    const { input, sent, results } = setup();
    input.take({ cols: 80, rows: 24 }, OLD);
    input.sendEvent({ key: { action: "press", code: "KeyY", mods: 0, text: "y" } }, "y");
    input.send("你");
    input.sendEvent(
      {
        mouse: {
          action: "press",
          button: "left",
          mods: 0,
          x: 1,
          y: 1,
          cellWidth: 8,
          cellHeight: 16,
        },
      },
      "",
    );
    expect(sent).toEqual([
      ["take", 80, 24],
      ["key", "KeyY", "press"],
      ["input", "你"],
      ["mouse", "press", "left"],
    ]);
    input.onUnsent(0);
    input.onWritten(2, performance.timeOrigin + 1);
    expect(results).toEqual(["unsent:y", "ok:"]);
  });

  it("保留视图再次接管时，活通道只调整尺寸；释放后迟到的 active 不恢复确认", () => {
    const { input } = setup();
    input.take({ cols: 80, rows: 24 }, OLD);
    input.onHostControl("active");
    input.suspend();
    input.take({ cols: 100, rows: 32 }, NEW);
    expect(input.confirmed).toBe(true);
    input.release();
    input.onHostControl("active");
    expect(input.confirmed).toBe(false);
  });

  it("过长的输入不发", () => {
    const { input, sent } = setup();
    input.take({ cols: 80, rows: 24 }, OLD);
    expect(input.send("x".repeat(5000))).toBe(0);
    expect(input.send("")).toBe(0);
    expect(sent).toEqual([["take", 80, 24]]);
  });

  it("Host 报的写入时间成为按键延迟追踪的 core 点位", () => {
    const { input, tracer } = setup();
    const pane = {};
    input.take({ cols: 80, rows: 24 }, OLD);
    const trace = tracer.begin(pane, performance.now());
    input.send("a", trace);
    input.onWritten(0, performance.timeOrigin + performance.now());
    tracer.painted(tracer.echo(pane, performance.now()), performance.now());
    const [sample] = tracer.samples();
    expect(sample?.path).toBe("local");
    expect(sample?.hops.uplink).toBeGreaterThanOrEqual(0);
  });

  it("别处接管（新代次的 other）时放开；接管前代次的过时事件和自己的 self 不放开", () => {
    const { input, sent } = setup();
    input.take({ cols: 80, rows: 24 }, OLD);
    input.onControl(event("other", OLD));
    input.onControl(event("self", NEW));
    expect(input.attached).toBe(true);
    input.onControl(event("other", "00000000-0000-4000-8000-000000000003"));
    expect(input.attached).toBe(false);
    expect(sent.at(-1)).toEqual(["release"]);
  });

  it("隐藏时挂起不放开：Companion 挂起租约给的「无人操作」不放开，期间别处接管才放开", () => {
    const { input, sent } = setup();
    input.take({ cols: 80, rows: 24 }, OLD);
    input.onHostControl("active");
    input.suspend();
    expect(input.canWrite()).toBe(false);
    input.onControl(event("none", NEW));
    expect(input.attached).toBe(true);
    // 隐藏期间不改尺寸。
    input.resize({ cols: 70, rows: 20 });
    expect(sent).toEqual([["take", 80, 24]]);

    // 回到前台重新接管：同一个通道只改尺寸（Host 侧），可以再写。
    input.take({ cols: 90, rows: 30 }, NEW);
    expect(input.canWrite()).toBe(true);
    input.suspend();
    input.onControl(event("other", "00000000-0000-4000-8000-000000000004"));
    expect(input.attached).toBe(false);
    expect(sent.at(-1)).toEqual(["release"]);
  });

  it("未确认的通道挂起时在松键之后释放，迟到确认不恢复写入", () => {
    const { input, sent } = setup();
    input.take({ cols: 80, rows: 24 }, OLD);
    input.sendEvent({ key: { action: "press", code: "KeyA", mods: 0 } }, "a");
    input.sendEvent({ key: { action: "release", code: "KeyA", mods: 0 } }, "");
    input.suspend();
    input.onHostControl("active");
    expect(sent).toEqual([
      ["take", 80, 24],
      ["key", "KeyA", "press"],
      ["key", "KeyA", "release"],
      ["release"],
    ]);
    expect(input.canWrite()).toBe(false);
    expect(input.confirmed).toBe(false);
  });

  it("旧通道的 active 到达时新 attach 仍在等待，再次隐藏仍释放", async () => {
    const { port1, port2 } = new MessageChannel();
    const requests: TerminalHostRequest[] = [];
    port2.on("message", (data: unknown) => {
      requests.push(terminalHostRequestSchema.parse(data));
    });
    let barrier = false;
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      {
        frame() {},
        end() {},
        control: (state) => input.onHostControl(state),
        written: () => (barrier = true),
      },
    );
    const input = new HostInput(subscription, createLatencyTracer({ enabled: false }), {
      accepted() {},
      unsent() {},
      controlLost() {},
    });
    try {
      input.take({ cols: 80, rows: 24 }, OLD);
      input.suspend();
      input.take({ cols: 90, rows: 30 }, NEW);
      await expect.poll(() => requests.length).toBe(4);
      const first = requests[1];
      if (first?.kind !== "take") throw new Error("缺少旧通道接管");
      port2.postMessage({ kind: "control", id: first.id, takeId: first.takeId, state: "active" });
      port2.postMessage({ kind: "written", id: first.id, seq: 0, at: 1 });
      await expect.poll(() => barrier).toBe(true);
      input.suspend();
      await expect
        .poll(() => requests.map(({ kind }) => kind))
        .toEqual(["subscribe", "take", "release", "take", "release"]);
      expect(input.confirmed).toBe(false);
      expect(input.canWrite()).toBe(false);
    } finally {
      subscription();
      port1.close();
      port2.close();
    }
  });

  it("Host 报接管被拒或通道断了：不再算接管中，后续输入要重新接管", () => {
    const { input } = setup();
    input.take({ cols: 80, rows: 24 }, OLD);
    input.onHostControl("active");
    expect(input.canWrite()).toBe(true);
    input.onHostControl("unavailable");
    expect(input.canWrite()).toBe(false);
  });

  it("「经 Sigo 输入」的记录节流：一秒内只报一次", () => {
    const { input } = setup();
    expect(input.activityDue(10_000)).toBe(true);
    expect(input.activityDue(10_500)).toBe(false);
    expect(input.activityDue(11_000)).toBe(true);
  });

  it("预测回显（SIGO-191）挂在 Host 输入上：按键喂预测、回执量往返、屏幕帧核对，文本输入开新一轮", () => {
    const { subscription } = fakeSubscription();
    let now = 0;
    let line = " ".repeat(10);
    const cursor = { x: 0, y: 0, visible: true };
    const screen: LocalEchoScreen = {
      getCursor: () => ({ ...cursor }),
      getDimensions: () => ({ cols: 10, rows: 2 }),
      getLine: (y) =>
        y === 0
          ? line.split("").map((char) => ({
              codepoint: char === " " ? 0 : (char.codePointAt(0) ?? 0),
              fg_r: 0,
              fg_g: 0,
              fg_b: 0,
              bg_r: 0,
              bg_g: 0,
              bg_b: 0,
              flags: 0,
              width: 1,
              hyperlink_id: 0,
              grapheme_len: 0,
            }))
          : null,
      getGraphemeString: () => "",
    };
    const shown: (TerminalPrediction | null)[] = [];
    const echo = new LocalEcho(screen, {
      now: () => now,
      setTimer: () => 0,
      clearTimer: () => undefined,
      onChange: (prediction) => shown.push(prediction),
    });
    const input = new HostInput(
      subscription,
      createLatencyTracer({ enabled: false }),
      { accepted: () => undefined, unsent: () => undefined, controlLost: () => undefined },
      echo,
    );
    input.take({ cols: 10, rows: 2 }, OLD);
    const typed = (text: string) => ({
      key: { action: "press" as const, code: "KeyA", mods: 0, text },
    });
    // 第 0 段：回车，150ms 后回执到（量出往返）；第 1 段：a，回执后程序回显、帧到。
    input.sendEvent({ key: { action: "press", code: "Enter", mods: 0 } }, "\r");
    now += 150;
    input.onWritten(0, performance.timeOrigin);
    input.sendEvent(typed("a"), "a");
    now += 150;
    input.onWritten(1, performance.timeOrigin);
    line = "a" + line.slice(1);
    cursor.x = 1;
    input.onScreenFrame();
    input.sendEvent(typed("b"), "b");
    expect(shown.at(-1)).toEqual({
      cells: [{ col: 1, row: 0, text: "b" }],
      cursor: { col: 2, row: 0 },
    });
    // 粘贴（文本输入）之后的字先试探；尺寸帧撤掉已画的预测。
    input.send("xyz");
    input.sendEvent(typed("c"), "c");
    expect(shown.at(-1)?.cells.map((cell) => cell.text)).toEqual(["b"]);
    input.onScreenResize();
    expect(shown.at(-1)).toBeNull();
  });
});

describe("焦点上报（SIGO-193）", () => {
  it("接管中焦点变化直接报给 Host；没接管时只记下", () => {
    const { input, sent } = setup();
    input.setFocus(true);
    expect(sent).toEqual([]);
    input.take({ cols: 80, rows: 24 }, OLD);
    input.setFocus(false);
    input.setFocus(true);
    expect(sent).toEqual([
      ["take", 80, 24],
      ["focus", true],
      ["focus", false],
      ["focus", true],
    ]);
  });

  it("接管时窗格已有焦点：紧跟接管报一次得到焦点；隐藏挂起后不报", () => {
    const { input, sent } = setup();
    input.setFocus(true);
    input.take({ cols: 80, rows: 24 }, OLD);
    input.onHostControl("active");
    input.suspend();
    input.setFocus(false);
    expect(sent).toEqual([
      ["take", 80, 24],
      ["focus", true],
    ]);
  });

  it("没有焦点时接管不报焦点", () => {
    const { input, sent } = setup();
    input.take({ cols: 80, rows: 24 }, OLD);
    expect(sent).toEqual([["take", 80, 24]]);
  });
});

describe("本机与桌面通道的输入结果未知语义（SIGO-260）", () => {
  it("本机通道发出按键后超时未收到回执 -> 进入 unknown，迟到 written/unsent 不再改变结果", () => {
    vi.useFakeTimers();
    try {
      const { input, sent, results } = setup();
      input.take({ cols: 80, rows: 24 }, OLD);
      input.sendEvent({ key: { action: "press", code: "KeyA", mods: 0, text: "a" } }, "a");
      input.send("bc");
      expect(sent).toEqual([
        ["take", 80, 24],
        ["key", "KeyA", "press"],
        ["input", "bc"],
      ]);
      vi.advanceTimersByTime(10_000);
      expect(results).toEqual(["unknown:a", "unknown:bc"]);
      // 迟到的回执必须被忽略，绝不覆盖已结算的 unknown，也不重放。
      input.onWritten(0, performance.timeOrigin);
      input.onUnsent(1);
      expect(results).toEqual(["unknown:a", "unknown:bc"]);
      expect(sent).toHaveLength(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("本机通道断线（onDisconnect）将所有在途输入标为 unknown；主动 dispose 清理计时器且不误报", () => {
    vi.useFakeTimers();
    try {
      const first = setup();
      first.input.take({ cols: 80, rows: 24 }, OLD);
      first.input.send("echo hi\r");
      first.input.onDisconnect();
      expect(first.results).toEqual(["unknown:echo hi\r"]);
      first.input.onWritten(0, performance.timeOrigin);
      expect(first.results).toEqual(["unknown:echo hi\r"]);

      const second = setup();
      second.input.take({ cols: 80, rows: 24 }, OLD);
      second.input.send("clean");
      second.input.dispose();
      vi.advanceTimersByTime(20_000);
      expect(second.results).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
