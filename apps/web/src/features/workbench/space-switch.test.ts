import { MAX_TERMINAL_INPUT_BYTES } from "@sigo/terminals/contract";
import { afterEach, expect, it, vi } from "vitest";

import { SceneInput } from "./scene-input.ts";
import { SpaceSwitch, spaceSwitchMode } from "./space-switch.ts";
import { WindowSceneHandoff } from "./window-scene.ts";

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

function setup(scope = "本机", from = "A") {
  const window = new WindowSceneHandoff();
  const scene = new SpaceSwitch(scope, true);
  scene.reset(from);
  const show = (spaceId: string, tabId?: string) => {
    const target = {
      kind: "workspace",
      environmentId: "本机",
      coreId: "core",
      spaceId,
      ...(tabId && { tabId }),
    } as const;
    void window.open({ resolve: () => target, navigate: async () => {} });
    scene.openWindow(window, window.snapshot().request!, target);
    return scene.snapshot().request!;
  };
  return { window, scene, show };
}

it("新意图撤销旧缓存候选，旧回执不能发布或解锁", () => {
  const { scene, show } = setup();
  const first = show("B");
  const last = show("C");
  scene.prepare(first);
  expect(scene.snapshot().tryCache).toBe(true);
  scene.prepare(last);
  expect(scene.snapshot().tryCache).toBe(false);
  const present = vi.fn();
  expect(scene.publish(first, false, present)).toBe(false);
  expect(scene.snapshot().displayed).toBe("A");
  expect(scene.publish(last, false, present)).toBe(true);
  expect(scene.publish(last, false, present)).toBe(false);
  expect(present).toHaveBeenCalledTimes(1);
  expect(scene.snapshot().displayed).toBe("C");
});

it("同标签交接只在发布后授权目标校尺；取消恢复来源，失权重试须重新确认", () => {
  const { window, scene, show } = setup("本机", "工作");
  let visible = "甲";
  scene.registerTabs(
    () => visible,
    (_space, tab) => {
      visible = tab!;
    },
  );
  const canceled = show("工作", "乙");
  expect(scene.inputMode("工作", "甲")).toBe("blocked");
  expect(scene.canClaim("工作", "乙")).toBe(false);
  window.cancel();
  expect(canceled.signal.aborted).toBe(true);
  expect(scene.inputMode("工作", "甲")).toBe("open");
  const selected = show("工作", "乙");
  scene.publish(selected, false, () => {});
  expect(visible).toBe("乙");
  expect(scene.inputMode("工作", "乙")).toBe("queue");
  expect(scene.canClaim("工作", "乙")).toBe(false);
  scene.allowControl(selected);
  expect(scene.canClaim("工作", "乙")).toBe(true);
  expect(scene.canClaim("工作", "甲")).toBe(false);
  scene.fail(selected, "目标终端已失去输入权");
  scene.finish(selected);
  expect(scene.inputMode("工作", "乙")).toBe("blocked");
  const retry = show("工作", "乙");
  expect(scene.snapshot().tryCache).toBe(false);
  scene.publish(retry, false, () => {});
  scene.allowControl(retry);
  scene.finish(retry);
  expect(scene.inputMode("工作", "乙")).toBe("open");
  expect(scene.inputMode("工作", "甲")).toBe("blocked");
});

it("目标队列按 UTF-8 字节与 64 项限流；取消不重放，新的订阅从空队列开始", () => {
  const { show } = setup();
  const subscription = new AbortController();
  const discard = vi.fn();
  const sent: number[] = [];
  const request = show("B");
  const input = new SceneInput(request, subscription.signal, discard);
  input.hold("界".repeat(MAX_TERMINAL_INPUT_BYTES), () => sent.push(-1));
  for (let i = 0; i < 65; i++) input.hold("x".repeat(MAX_TERMINAL_INPUT_BYTES), () => sent.push(i));
  expect(discard).toHaveBeenCalledTimes(2);
  expect(sent).toEqual([]);
  input.commit();
  expect(sent).toEqual(Array.from({ length: 64 }, (_, i) => i));
  const canceled = new SceneInput(request, subscription.signal, discard);
  canceled.hold("旧", () => sent.push(-1));
  show("C");
  canceled.commit();
  expect(discard).toHaveBeenCalledTimes(3);
  expect(sent).toHaveLength(64);
});

it("整组表面贴图失败时窗口仍显示来源，打开结果为失败", async () => {
  const window = new WindowSceneHandoff();
  const scene = new SpaceSwitch("本机");
  const source = {
    kind: "workspace",
    environmentId: "本机",
    coreId: "core",
    spaceId: "A",
  } as const;
  const target = { ...source, spaceId: "B" };
  window.remember(source);
  scene.reset("A");
  const opened = window.open({ resolve: () => target, navigate: async () => {} });
  scene.openWindow(window, window.snapshot().request!, target);
  const request = scene.snapshot().request!;
  expect(() =>
    scene.publish(request, false, () => {
      throw new Error("画布不可用");
    }),
  ).toThrow("画布不可用");
  scene.fail(request, "无法显示目标");
  expect(await opened).toBe(false);
  expect(window.snapshot().displayed).toBe(source);
  expect(scene.snapshot().displayed).toBe("A");
  expect(scene.inputMode("A")).toBe("open");
});

it("发布前重新解析到另一个窗格或已撤权时，不消费上一份表面", () => {
  vi.stubGlobal("requestAnimationFrame", vi.fn());
  const { window, scene } = setup();
  const target = {
    kind: "workspace",
    environmentId: "本机",
    coreId: "core",
    spaceId: "B",
    paneId: "甲",
  } as const;
  let paneId = "甲";
  void window.open({
    resolve: () => target,
    revalidate() {
      if (!paneId) throw new Error("已撤权");
      return { ...target, paneId };
    },
    navigate: async () => {},
  });
  scene.openWindow(window, window.snapshot().request!, target);
  const show = vi.fn();
  paneId = "乙";
  expect(scene.publish(scene.snapshot().request!, true, show)).toBe(false);
  expect(window.snapshot().request?.target).toEqual({ ...target, paneId: "乙" });
  scene.openWindow(window, window.snapshot().request!, { ...target, paneId });
  paneId = "";
  expect(scene.publish(scene.snapshot().request!, true, show)).toBe(false);
  expect(window.snapshot().phase).toBe("failed");
  expect(scene.snapshot().displayed).toBe("A");
  expect(show).not.toHaveBeenCalled();
});

it("发布通知当场打开下一目标时，两次导航各自结算", async () => {
  const window = new WindowSceneHandoff();
  const target = {
    kind: "workspace",
    environmentId: "本机",
    coreId: "core",
    spaceId: "B",
  } as const;
  const first = window.open({ resolve: () => target, navigate: async () => {} });
  let second: Promise<boolean> | undefined;
  const stop = window.subscribe(() => {
    if (window.snapshot().phase !== "published") return;
    stop();
    second = window.open({
      resolve: () => ({ ...target, spaceId: "C" }),
      navigate: async () => {},
    });
  });
  window.publish(window.snapshot().request!);
  window.cancel();
  expect(await first).toBe(true);
  expect(await second).toBe(false);
});

it("跨槽目标首发后接管失败，回到原槽并恢复来源输入", () => {
  const window = new WindowSceneHandoff();
  const source = {
    kind: "workspace",
    environmentId: "甲",
    coreId: "a",
    spaceId: "A",
    tabId: "a2",
  } as const;
  const target = { ...source, environmentId: "乙", spaceId: "B" };
  window.remember(source);
  void window.open({ resolve: () => target, navigate: async () => {} });
  const request = window.snapshot().request!;
  window.publish(request, "candidate");
  expect(window.snapshot().slot).toBe(1);
  window.fail(request, "接管连接中断");
  expect(window.snapshot()).toMatchObject({ phase: "failed", slot: 0, displayed: source });
  expect(window.blocksInput()).toBe(false);
});

it("新目标准备失败后重新校尺已显示目标，保留失败目标的重试入口", () => {
  const scene = new WindowSceneHandoff();
  const a = { kind: "workspace", environmentId: "甲", coreId: "a", spaceId: "A" } as const;
  const b = { ...a, environmentId: "乙", spaceId: "B" };
  const c = { ...a, environmentId: "丙", spaceId: "C" };
  scene.remember(a);
  void scene.open({ resolve: () => b, navigate: async () => {} });
  const before = scene.snapshot().request!;
  scene.publish(before, "candidate", "b2");
  const input = new SceneInput(before, new AbortController().signal, () => {});
  const send = vi.fn();
  input.hold("旧", send);
  const intent = { resolve: vi.fn(() => c), navigate: async () => {} };
  void scene.open(intent);
  const failed = scene.snapshot().request!;
  scene.fail(failed, "目标连接中断");
  const recovery = scene.snapshot().request!;
  expect(scene.snapshot()).toMatchObject({
    phase: "published",
    slot: 1,
    displayed: { ...b, tabId: "b2" },
  });
  expect(recovery.signal).not.toBe(before.signal);
  expect(recovery.signal.aborted).toBe(false);
  input.commit();
  expect(send).not.toHaveBeenCalled();
  scene.finish();
  expect(scene.snapshot()).toMatchObject({
    phase: "failed",
    request: failed,
    error: "目标连接中断",
  });
  expect(scene.blocksInput()).toBe(false);
  void scene.open(intent);
  expect(intent.resolve).toHaveBeenLastCalledWith(expect.any(AbortSignal), true);
});
