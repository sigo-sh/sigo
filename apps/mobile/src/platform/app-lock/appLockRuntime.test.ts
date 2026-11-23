// SIGLA-1494：App 锁 runtime 的接线——偏好读写、开关前认证、冷启自动拉起、认证面不叠弹。
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  appStateListeners: [] as ((status: string) => void)[],
  stored: null as string | null,
  setItem: vi.fn(),
  authenticate: vi.fn(),
}));

vi.mock("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: (_: string, listener: (status: string) => void) => {
      mocks.appStateListeners.push(listener);
      return { remove: vi.fn() };
    },
  },
}));
vi.mock("@lingui/core", () => ({
  i18n: {
    _: (descriptor: { message?: string; id: string }) => descriptor.message ?? descriptor.id,
  },
}));
vi.mock("expo-sqlite/kv-store", () => ({
  Storage: {
    getItem: () => Promise.resolve(mocks.stored),
    setItem: mocks.setItem,
  },
}));
vi.mock("../../../modules/sigla-app-lock/src", () => ({
  SiglaAppLock: { authenticate: mocks.authenticate, authenticationAvailability: vi.fn() },
}));

type Runtime = typeof import("./appLockRuntime");

/** runtime 是模块级单例：每条用例重新求值一份。 */
async function freshRuntime(stored: string | null): Promise<Runtime> {
  vi.resetModules();
  mocks.appStateListeners = [];
  mocks.stored = stored;
  const runtime = await import("./appLockRuntime");
  runtime.startAppLockRuntime();
  await vi.waitFor(() => expect(storeSnapshot(runtime).enabled).not.toBeNull());
  return runtime;
}

function storeSnapshot(runtime: Runtime) {
  return runtime.readAppLockState();
}

describe("appLockRuntime", () => {
  beforeEach(() => {
    mocks.setItem.mockReset().mockResolvedValue(undefined);
    mocks.authenticate.mockReset().mockResolvedValue("cancelled");
  });

  it("偏好关：冷启读回即撤遮罩，不拉认证", async () => {
    const runtime = await freshRuntime(null);
    expect(storeSnapshot(runtime)).toMatchObject({ enabled: false, locked: false });
    expect(mocks.authenticate).not.toHaveBeenCalled();
  });

  it("偏好开：冷启即锁并自动拉起一次认证；成功即解锁", async () => {
    mocks.authenticate.mockResolvedValue("success");
    const runtime = await freshRuntime("on");
    expect(mocks.authenticate).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(storeSnapshot(runtime).locked).toBe(false));
  });

  it("认证取消：保持锁定，按钮重试成功才解锁", async () => {
    mocks.authenticate.mockResolvedValueOnce("cancelled");
    const runtime = await freshRuntime("on");
    await vi.waitFor(() => expect(mocks.authenticate).toHaveBeenCalledTimes(1));
    expect(storeSnapshot(runtime).locked).toBe(true);
    mocks.authenticate.mockResolvedValueOnce("success");
    expect(await runtime.unlockApp()).toBe("success");
    expect(storeSnapshot(runtime).locked).toBe(false);
  });

  it("同一时刻只弹一个认证面", async () => {
    let resolve: (value: string) => void = () => undefined;
    mocks.authenticate.mockReturnValue(new Promise((r) => (resolve = r)));
    const runtime = await freshRuntime(null);
    const first = runtime.unlockApp();
    const second = runtime.unlockApp();
    resolve("failed");
    await Promise.all([first, second]);
    expect(mocks.authenticate).toHaveBeenCalledTimes(1);
  });

  it("打开开关：认证成功才开并持久化；取消保持关、不写", async () => {
    const runtime = await freshRuntime(null);
    mocks.authenticate.mockResolvedValueOnce("cancelled");
    expect(await runtime.enableAppLock()).toBe("cancelled");
    expect(storeSnapshot(runtime).enabled).toBe(false);
    expect(mocks.setItem).not.toHaveBeenCalled();

    mocks.authenticate.mockResolvedValueOnce("success");
    expect(await runtime.enableAppLock()).toBe("success");
    expect(storeSnapshot(runtime)).toMatchObject({ enabled: true, locked: false });
    expect(mocks.setItem).toHaveBeenCalledWith("sigla.mobile.app-lock", "on");
  });

  it("关闭开关不要求认证，持久化为关", async () => {
    const runtime = await freshRuntime("on");
    runtime.disableAppLock();
    expect(storeSnapshot(runtime)).toMatchObject({ enabled: false, locked: false });
    expect(mocks.setItem).toHaveBeenCalledWith("sigla.mobile.app-lock", "off");
  });

  it("AppState 事件驱动遮罩：进后台遮、回来撤", async () => {
    const runtime = await freshRuntime(null);
    for (const listener of mocks.appStateListeners) listener("background");
    expect(storeSnapshot(runtime).lifecycle).toBe("background");
    for (const listener of mocks.appStateListeners) listener("active");
    expect(storeSnapshot(runtime).lifecycle).toBe("active");
  });
});
