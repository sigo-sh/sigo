import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("expo-splash-screen", () => ({
  hideAsync: vi.fn(() => Promise.resolve(true)),
  preventAutoHideAsync: vi.fn(() => Promise.resolve(true)),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mountedProbe = vi.hoisted(() => vi.fn());

function Probe() {
  mountedProbe();
  return null;
}

async function load() {
  vi.resetModules();
  const curtain = await import("../launch-curtain/launchCurtain");
  const deferred = await import("./DeferredMount");
  return { ...curtain, ...deferred };
}

describe("DeferredMount", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mountedProbe.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("幕布收起前不挂，收起后挂", async () => {
    const { DeferredMount, revealApp } = await load();
    const renderer = createRoot();
    await act(async () =>
      renderer.render(createElement(DeferredMount, null, createElement(Probe))),
    );
    expect(mountedProbe).not.toHaveBeenCalled();

    await act(async () => revealApp());
    expect(mountedProbe).toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it("幕布迟迟不收，兜底计时器照样挂", async () => {
    const { DeferredMount, DEFERRED_MOUNT_FALLBACK_MS } = await load();
    const renderer = createRoot();
    await act(async () =>
      renderer.render(createElement(DeferredMount, null, createElement(Probe))),
    );
    expect(mountedProbe).not.toHaveBeenCalled();

    await act(async () => vi.advanceTimersByTime(DEFERRED_MOUNT_FALLBACK_MS));
    expect(mountedProbe).toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});
