// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { createModalStackStore } from "./modal-stack-store";

describe("modal stack store", () => {
  it("初始快照稳定，并在注册时立即发布新栈", () => {
    const store = createModalStackStore();
    const initialSnapshot = store.getSnapshot();
    const listener = vi.fn();
    store.subscribe(listener);

    store.register("dialog-a");

    expect(initialSnapshot).toEqual([]);
    expect(store.getSnapshot()).toEqual(["dialog-a"]);
    expect(store.getSnapshot()).toBe(store.getSnapshot());
    expect(listener).toHaveBeenCalledOnce();
  });

  it("重复 id 注销时只移除最后一次注册", () => {
    let publish: (() => void) | undefined;
    const store = createModalStackStore((nextPublish) => {
      publish = nextPublish;
    });
    const unregisterFirst = store.register("dialog-a");
    store.register("dialog-a");

    unregisterFirst();
    publish?.();

    expect(store.getSnapshot()).toEqual(["dialog-a"]);
  });

  it("浏览器延迟注销发布前不提前暴露 mutable stack", () => {
    let publish: (() => void) | undefined;
    const schedulePublication = vi.fn((nextPublish: () => void) => {
      publish = nextPublish;
    });
    const store = createModalStackStore(schedulePublication);
    const unregister = store.register("dialog-a");
    const registeredSnapshot = store.getSnapshot();

    unregister();

    expect(schedulePublication).toHaveBeenCalledOnce();
    expect(store.getSnapshot()).toBe(registeredSnapshot);
    expect(store.getSnapshot()).toEqual(["dialog-a"]);

    publish?.();

    expect(store.getSnapshot()).toEqual([]);
  });

  it("unsubscribe 后不再通知 listener", () => {
    const store = createModalStackStore();
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    unsubscribe();
    store.register("dialog-a");

    expect(listener).not.toHaveBeenCalled();
  });

  it("server snapshot 在未发布时保持稳定引用", () => {
    let publish: (() => void) | undefined;
    const store = createModalStackStore((nextPublish) => {
      publish = nextPublish;
    });
    const unregister = store.register("dialog-a");
    const serverSnapshot = store.getServerSnapshot();

    unregister();

    expect(store.getServerSnapshot()).toBe(serverSnapshot);
    expect(store.getServerSnapshot()).toBe(store.getSnapshot());

    publish?.();

    expect(store.getServerSnapshot()).toBe(store.getSnapshot());
  });

  it("无 window 时注销立即发布", () => {
    const browserWindow = window;
    vi.stubGlobal("window", undefined);

    try {
      const store = createModalStackStore();
      const unregister = store.register("dialog-a");

      unregister();

      expect(store.getSnapshot()).toEqual([]);
    } finally {
      vi.stubGlobal("window", browserWindow);
    }
  });
});
