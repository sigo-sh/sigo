import type { TerminalKeyEvent, TerminalMouseEvent } from "@sigo/terminal-host/client";
import type { TerminalControlEvent } from "@sigo/terminals/contract";
import { describe, expect, it } from "vitest";

import { createLatencyTracer } from "../dev-hud/latency-trace.ts";
import { HostInput } from "./host-control.ts";
import type { TerminalSubscription } from "./host-terminal.ts";

const OLD = "00000000-0000-4000-8000-000000000001";
const NEW = "00000000-0000-4000-8000-000000000002";
const STREAM = "00000000-0000-4000-8000-0000000000aa";

/** 替身订阅：记下端口上发了什么（按顺序），输入序号从 0 递增。 */
function fakeSubscription() {
  const sent: unknown[][] = [];
  let seq = 0;
  const subscription: TerminalSubscription = Object.assign(() => sent.push(["stop"]), {
    pause: () => sent.push(["pause"]),
    resume: () => sent.push(["resume"]),
    requestHistory: () => undefined,
    take: ({ cols, rows }: { cols: number; rows: number }) => sent.push(["take", cols, rows]),
    input: (bytes: Uint8Array) => {
      sent.push(["input", new TextDecoder().decode(bytes)]);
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
  });
  return { input, sent, tracer, results };
}

function event(owner: TerminalControlEvent["owner"], generation: string): TerminalControlEvent {
  return owner === "other"
    ? { kind: "control", streamId: STREAM, generation, owner, holder: { kind: "computer" } }
    : { kind: "control", streamId: STREAM, generation, owner };
}

describe("Host 路径上的输入与接管", () => {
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
});
