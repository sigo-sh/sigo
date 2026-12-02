import { describe, expect, it, vi } from "vitest";

import { WindowSceneHandoff, type WindowWorkspaceTarget } from "./window-scene.ts";

// SIGO-290：本机本地呈现时，窗口交接在 open() 里就地呈现，不进入「准备中」，地址更新跟在后面。

const target = (spaceId: string, tabId?: string): WindowWorkspaceTarget => ({
  kind: "workspace",
  environmentId: "env",
  coreId: "core",
  spaceId,
  ...(tabId && { tabId }),
});

describe("窗口交接的就地呈现", () => {
  it("工作台能就地呈现时同步切好选择，不进入准备，画面提交后才记 displayed 并更新地址", async () => {
    const scene = new WindowSceneHandoff();
    const navigated: WindowWorkspaceTarget[] = [];
    scene.selection.register((wanted) => {
      const { environmentId, coreId, spaceId } = wanted;
      scene.selection.choose({ environmentId, coreId, spaceId, tabId: "t2" });
      return { ...wanted, tabId: "t2" };
    });
    const opened = scene.open({
      resolve: () => target("s2"),
      navigate: async (shown) => {
        navigated.push(shown as WindowWorkspaceTarget);
      },
    });
    expect(scene.snapshot().phase).toBe("idle");
    // displayed 与地址都等到画面提交之后，点击那一帧只写选择
    expect(scene.snapshot().displayed).toBeUndefined();
    expect(navigated).toEqual([]);
    expect(scene.selection.choice()).toEqual({
      environmentId: "env",
      coreId: "core",
      spaceId: "s2",
      tabId: "t2",
    });
    expect(await opened).toBe(true);
    await vi.waitFor(() => expect(navigated).toEqual([target("s2", "t2")]));
    expect(scene.snapshot().displayed).toEqual(target("s2", "t2"));
  });

  it("就地呈现取消正在准备的上一次选择", () => {
    const scene = new WindowSceneHandoff();
    let accept = false;
    scene.selection.register((wanted) => (accept ? wanted : undefined));
    const slow = scene.open({
      resolve: () => target("s1"),
      navigate: async () => {},
    });
    expect(scene.snapshot().phase).toBe("opening");
    const aborted = scene.snapshot().request!.signal;
    accept = true;
    void scene.open({ resolve: () => target("s3"), navigate: async () => {} });
    expect(aborted.aborted).toBe(true);
    expect(scene.snapshot().phase).toBe("idle");
    return expect(slow).resolves.toBe(false);
  });

  it("目标要异步解析或工作台拒绝时走完整交接", () => {
    const scene = new WindowSceneHandoff();
    const presenter = vi.fn(() => undefined);
    scene.selection.register(presenter);
    void scene.open({ resolve: () => target("gone"), navigate: async () => {} });
    expect(presenter).toHaveBeenCalledOnce();
    expect(scene.snapshot().phase).toBe("opening");
    presenter.mockClear();
    void scene.open({
      resolve: () => Promise.resolve(target("s1")),
      navigate: async () => {},
    });
    expect(presenter).not.toHaveBeenCalled();
    expect(scene.snapshot().phase).toBe("opening");
  });

  it("注销后清掉选择", () => {
    const scene = new WindowSceneHandoff();
    const stop = scene.selection.register((wanted) => wanted);
    scene.selection.choose({ environmentId: "env", coreId: "core", spaceId: "s", tabId: "t" });
    stop();
    expect(scene.selection.choice()).toBeUndefined();
  });
});
