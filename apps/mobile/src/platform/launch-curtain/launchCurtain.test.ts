import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const splash = vi.hoisted(() => ({
  hideAsync: vi.fn(() => Promise.resolve(true)),
  preventAutoHideAsync: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("expo-splash-screen", () => splash);

async function load() {
  vi.resetModules();
  return import("./launchCurtain");
}

describe("launchCurtain", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    splash.hideAsync.mockClear();
    splash.preventAutoHideAsync.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("落点屏画好就收，只收一次；之后超时不再重复", async () => {
    const { holdLaunchCurtain, revealApp, LAUNCH_CURTAIN_TIMEOUT_MS } = await load();
    holdLaunchCurtain();
    expect(splash.preventAutoHideAsync).toHaveBeenCalledOnce();
    expect(splash.hideAsync).not.toHaveBeenCalled();
    revealApp();
    revealApp();
    vi.advanceTimersByTime(LAUNCH_CURTAIN_TIMEOUT_MS);
    expect(splash.hideAsync).toHaveBeenCalledOnce();
  });

  it("落点屏一直没好 ⇒ 超时兜底收起，不会卡在启动屏", async () => {
    const { holdLaunchCurtain, LAUNCH_CURTAIN_TIMEOUT_MS } = await load();
    holdLaunchCurtain();
    vi.advanceTimersByTime(LAUNCH_CURTAIN_TIMEOUT_MS - 1);
    expect(splash.hideAsync).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(splash.hideAsync).toHaveBeenCalledOnce();
  });
});
