import { MAX_TERMINAL_INPUT_BYTES } from "@sigo/terminals/contract";
import { afterEach, expect, it, vi } from "vitest";

import { SceneInput } from "./scene-input.ts";
import { SpaceSwitch, spaceSwitchMode } from "./space-switch.ts";

afterEach(() => vi.unstubAllGlobals());

it("支持整窗交接时首次启动默认启用热切，显式关闭后仍可回退", () => {
  vi.stubGlobal("document", { startViewTransition: vi.fn() });
  const getItem = vi.fn((): string | null => null);
  vi.stubGlobal("localStorage", { getItem });
  expect(spaceSwitchMode()).toBe("canvas-hot");
  getItem.mockReturnValue("off");
  expect(spaceSwitchMode()).toBeUndefined();
  getItem.mockReturnValue("canvas");
  expect(spaceSwitchMode()).toBe("canvas");
  getItem.mockReturnValue("canvas-hot");
  expect(spaceSwitchMode()).toBe("canvas-hot");
  getItem.mockReturnValue("unknown");
  expect(spaceSwitchMode()).toBeUndefined();
});

it("存储不可读时仍使用默认交接；浏览器缺少能力时关闭", () => {
  vi.stubGlobal("document", { startViewTransition: vi.fn() });
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("存储不可用");
    },
  });
  expect(spaceSwitchMode()).toBe("canvas-hot");
  vi.stubGlobal("document", {});
  expect(spaceSwitchMode()).toBeUndefined();
});

it("替换准备中的目标后，迟到的绘制回执不能改变当前 Space", () => {
  const handoff = new SpaceSwitch();
  const first = handoff.request("A", "B");
  const last = handoff.request("A", "C");
  expect(handoff.publish(first)).toBe(false);
  expect(handoff.snapshot().displayed).toBe("A");
  expect(handoff.publish(last)).toBe(true);
  expect(handoff.snapshot().displayed).toBe("C");
});

it("取消和失效分别恢复可用场景，过时的接管回执不能解锁", () => {
  const scene = new SpaceSwitch("本机");
  scene.navigate("A");
  scene.navigate("B");
  const first = scene.snapshot().request!;
  expect(scene.inputMode("A")).toBe("blocked");
  scene.navigate("A");
  expect(first.signal.aborted).toBe(true);
  expect(scene.inputMode("A")).toBe("open");
  scene.navigate("B");
  const retry = scene.snapshot().request!;
  scene.publish(retry);
  expect(scene.inputMode("B")).toBe("queue");
  scene.fail(retry, "输入权已变化");
  scene.finish(retry);
  expect(scene.inputMode("B")).toBe("blocked");
  expect(scene.snapshot().phase).toBe("failed");
  scene.navigate("C");
  scene.fail(scene.snapshot().request!, "目标已删除");
  expect(scene.inputMode("B")).toBe("blocked");
});

it("目标队列按 UTF-8 字节与 64 项限流；取消不重放，新的订阅从空队列开始", () => {
  const scene = new SpaceSwitch();
  const subscription = new AbortController();
  const discard = vi.fn();
  const sent: number[] = [];
  const request = scene.request("A", "B");
  const input = new SceneInput(request, subscription.signal, discard);
  input.hold("界".repeat(MAX_TERMINAL_INPUT_BYTES), () => sent.push(-1));
  for (let i = 0; i < 65; i++) input.hold("x".repeat(MAX_TERMINAL_INPUT_BYTES), () => sent.push(i));
  expect(discard).toHaveBeenCalledTimes(2);
  expect(sent).toEqual([]);
  input.commit();
  expect(sent).toEqual(Array.from({ length: 64 }, (_, i) => i));
  const canceled = new SceneInput(request, subscription.signal, discard);
  canceled.hold("旧", () => sent.push(-1));
  scene.request("A", "C");
  canceled.commit();
  expect(discard).toHaveBeenCalledTimes(3);
  expect(sent).toHaveLength(64);
});

it("场景队列只给已入队的按下补松开，并和按下一起提交或取消", () => {
  const scene = new SpaceSwitch();
  const request = scene.request("A", "B");
  const input = new SceneInput(request, new AbortController().signal, vi.fn());
  const sent: string[] = [];
  input.hold("a", () => sent.push("按下 A"), "KeyA");
  input.hold("b", () => sent.push("按下 B"), "KeyB");
  expect(input.holdRelease("KeyC", () => sent.push("孤立松开"))).toBe(false);
  expect(input.holdRelease("KeyA", () => sent.push("松开 A"))).toBe(true);
  expect(input.holdRelease("KeyB", () => sent.push("松开 B"))).toBe(true);
  input.commit();
  expect(sent).toEqual(["按下 A", "按下 B", "松开 A", "松开 B"]);

  const canceled = new SceneInput(request, new AbortController().signal, vi.fn());
  canceled.hold("c", () => sent.push("按下 C"), "KeyC");
  expect(canceled.holdRelease("KeyC", () => sent.push("松开 C"))).toBe(true);
  scene.request("A", "D");
  canceled.commit();
  expect(sent).toHaveLength(4);
});

it("缓存候选失效只退回当前请求的准备区，替换后迟到的判定无效", () => {
  const scene = new SpaceSwitch("本机", true);
  const first = scene.request("A", "B");
  expect(scene.snapshot().tryCache).toBe(true);
  const last = scene.request("A", "C");
  scene.prepare(first);
  expect(scene.snapshot().tryCache).toBe(true);
  scene.prepare(last);
  expect(scene.snapshot().tryCache).toBe(false);
  expect(scene.publish(last)).toBe(true);
  expect(scene.publish(last)).toBe(false);
});

it("前台校尺期间保留旧场景且两端输入被屏蔽，取消恢复旧场景", () => {
  const scene = new SpaceSwitch();
  scene.reset("A");
  const request = scene.request("A", "B");
  scene.beginSizing(request);
  expect(scene.snapshot().displayed).toBe("A");
  expect(scene.canClaim("B")).toBe(true);
  expect(scene.canClaim("A")).toBe(false);
  expect(scene.inputMode("A")).toBe("blocked");
  expect(scene.inputMode("B")).toBe("blocked");
  scene.navigate("A");
  expect(scene.inputMode("A")).toBe("open");
  expect(scene.publish(request)).toBe(false);
});

it("同一 Space 切标签时只让目标校尺，取消后旧标签恢复，发布后只让目标输入", () => {
  const scene = new SpaceSwitch("本机", true);
  let visible = "甲";
  scene.registerTabs(
    () => visible,
    (_space, tab) => {
      visible = tab!;
    },
  );
  scene.reset("工作");
  scene.navigate("工作", "乙");
  const first = scene.snapshot().request!;
  expect(first.fromTabId).toBe("甲");
  expect(scene.snapshot().tryCache).toBe(true);
  scene.prepare(first);
  scene.beginSizing(first);
  expect(visible).toBe("甲");
  expect(scene.canClaim("工作", "乙")).toBe(true);
  expect(scene.canClaim("工作", "甲")).toBe(false);
  expect(scene.inputMode("工作", "乙")).toBe("blocked");
  scene.navigate("工作", "甲");
  expect(first.signal.aborted).toBe(true);
  expect(scene.inputMode("工作", "甲")).toBe("open");
  scene.navigate("工作", "乙");
  const second = scene.snapshot().request!;
  expect(scene.publish(first)).toBe(false);
  scene.publish(second);
  expect(visible).toBe("乙");
  expect(scene.inputMode("工作", "甲")).toBe("blocked");
  expect(scene.inputMode("工作", "乙")).toBe("queue");
  scene.allowControl(second);
  scene.finish(second);
  expect(scene.inputMode("工作", "乙")).toBe("open");
  expect(scene.inputMode("工作", "甲")).toBe("blocked");
});

it("同 Space 连选两个未发布的标签再点回旧标签，两个迟到回执都失效", () => {
  const scene = new SpaceSwitch("本机", true);
  const select = vi.fn();
  scene.registerTabs(() => "甲", select);
  scene.reset("工作");
  scene.navigate("工作", "乙");
  const b = scene.snapshot().request!;
  scene.beginSizing(b);
  scene.navigate("工作", "丙");
  const c = scene.snapshot().request!;
  expect(scene.publish(b)).toBe(false);
  scene.beginSizing(c);
  expect(scene.canClaim("工作", "丙")).toBe(true);
  expect(scene.canClaim("工作", "乙")).toBe(false);
  scene.navigate("工作", "甲");
  expect(scene.publish(c)).toBe(false);
  expect(select).not.toHaveBeenCalled();
  expect(scene.inputMode("工作", "甲")).toBe("open");
});

it("同 Space 已发布的标签失权后，重试须重新确认校尺才能接收输入", () => {
  const scene = new SpaceSwitch("本机", true);
  let displayed = "甲";
  scene.registerTabs(
    () => displayed,
    (_space, tab) => {
      displayed = tab!;
    },
  );
  scene.reset("工作");
  scene.navigate("工作", "乙");
  const old = scene.snapshot().request!;
  scene.publish(old);
  scene.allowControl(old);
  scene.fail(old, "目标终端已失去输入权");
  expect(scene.inputMode("工作", "乙")).toBe("blocked");
  const retry = scene.request("工作", old.target, old.tabId);
  expect(scene.snapshot().tryCache).toBe(false);
  scene.beginSizing(retry);
  expect(scene.canClaim("工作", "甲")).toBe(false);
  expect(scene.canClaim("工作", "乙")).toBe(true);
  scene.finish(old);
  expect(scene.inputMode("工作", "乙")).toBe("blocked");
  scene.publish(retry);
  scene.finish(retry);
  expect(scene.inputMode("工作", "乙")).toBe("open");
  expect(scene.inputMode("工作", "甲")).toBe("blocked");
});
