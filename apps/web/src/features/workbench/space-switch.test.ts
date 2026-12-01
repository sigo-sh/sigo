import { MAX_TERMINAL_INPUT_BYTES } from "@sigo/terminals/contract";
import { afterEach, expect, it, vi } from "vitest";

import { SceneInput } from "./scene-input.ts";
import { SpaceSwitch, spacePrewarmEnabled } from "./space-switch.ts";
import { WindowSceneHandoff } from "./window-scene.ts";

afterEach(() => vi.unstubAllGlobals());

it("默认预热；调试选项只关闭预热，交接无需 View Transition", () => {
  vi.stubGlobal("document", {});
  const getItem = vi.fn((): string | null => null);
  vi.stubGlobal("localStorage", { getItem });
  expect(spacePrewarmEnabled()).toBe(true);
  getItem.mockReturnValue("canvas");
  expect(spacePrewarmEnabled()).toBe(false);
  getItem.mockImplementation(() => {
    throw new Error("存储不可用");
  });
  expect(spacePrewarmEnabled()).toBe(true);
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

it("新意图撤销上一组准备中的窗格，旧回执不能发布或解锁", () => {
  const { scene, show } = setup();
  const first = show("B");
  const last = show("C");
  expect(scene.publish(first)).toBe(false);
  expect(scene.snapshot().displayed).toBe("A");
  expect(scene.publish(last)).toBe(true);
  expect(scene.publish(last)).toBe(false);
  expect(scene.snapshot().displayed).toBe("C");
});

it("同标签交接发布后允许目标输入排队；取消恢复来源，失权重试须重新确认", () => {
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
  scene.publish(selected);
  expect(visible).toBe("乙");
  expect(scene.inputMode("工作", "乙")).toBe("queue");
  expect(scene.canClaim("工作", "乙")).toBe(true);
  expect(scene.canClaim("工作", "甲")).toBe(false);
  scene.fail(selected, "目标终端已失去输入权");
  scene.finish(selected);
  expect(scene.inputMode("工作", "乙")).toBe("blocked");
  const retry = show("工作", "乙");
  scene.publish(retry);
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

it("场景队列只给已入队的按下补松开，并和按下一起提交或取消", () => {
  const { show } = setup();
  const request = show("B");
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
  show("D");
  canceled.commit();
  expect(sent).toHaveLength(4);
});

it("目标发布前屏蔽两端输入，取消恢复来源", () => {
  const { window, scene, show } = setup();
  const request = show("B");
  expect(scene.snapshot().displayed).toBe("A");
  expect(scene.inputMode("A")).toBe("blocked");
  expect(scene.inputMode("B")).toBe("blocked");
  window.cancel();
  expect(request.signal.aborted).toBe(true);
  expect(scene.snapshot().displayed).toBe("A");
  expect(scene.inputMode("A")).toBe("open");
  expect(scene.inputMode("B")).toBe("blocked");
});

it("目标画面准备失败时窗口仍显示来源，打开结果为失败", async () => {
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
  scene.fail(request, "无法显示目标");
  expect(await opened).toBe(false);
  expect(window.snapshot().displayed).toBe(source);
  expect(scene.snapshot().displayed).toBe("A");
  expect(scene.inputMode("A")).toBe("open");
});

it("发布前重新解析到另一个窗格或已撤权时，拒绝提交旧目标", () => {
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
  paneId = "乙";
  expect(scene.publish(scene.snapshot().request!)).toBe(false);
  expect(window.snapshot().request?.target).toEqual({ ...target, paneId: "乙" });
  scene.openWindow(window, window.snapshot().request!, { ...target, paneId });
  paneId = "";
  expect(scene.publish(scene.snapshot().request!)).toBe(false);
  expect(window.snapshot().phase).toBe("failed");
  expect(scene.snapshot().displayed).toBe("A");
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
