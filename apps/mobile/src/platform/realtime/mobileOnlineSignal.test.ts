// 壳注入 kernel 的在线信号（ADR-0324 决定 6）：netinfo 可达性 × AppState 前台。
//
// 锁的是**判据与失败方向**：后台 / 不可达当场 offline，两者都恢复才 online，未知一律按在线。
// netinfo 与 AppState 换成可手动推状态的替身，不 mock `@sigla/*` 包根。
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  type NetInfoListener = (state: { isInternetReachable: boolean | null }) => void;
  type AppStateListener = (state: string) => void;
  return {
    netInfoListeners: new Set<NetInfoListener>(),
    netInfoUnsubscribe: vi.fn(),
    netInfoAddEventListener: vi.fn(),
    netInfoConfigure: vi.fn(),
    appState: "active" as string,
    appStateListeners: new Set<AppStateListener>(),
    appStateRemove: vi.fn(),
    emitNetInfo(isInternetReachable: boolean | null) {
      mocks.netInfoListeners.forEach((listener) => listener({ isInternetReachable }));
    },
    emitAppState(state: string) {
      mocks.appState = state;
      mocks.appStateListeners.forEach((listener) => listener(state));
    },
  };
});

vi.mock("@react-native-community/netinfo", () => ({
  default: {
    configure: mocks.netInfoConfigure,
    addEventListener: (listener: (state: { isInternetReachable: boolean | null }) => void) => {
      mocks.netInfoAddEventListener();
      mocks.netInfoListeners.add(listener);
      return () => {
        mocks.netInfoListeners.delete(listener);
        mocks.netInfoUnsubscribe();
      };
    },
  },
}));
vi.mock("react-native", () => ({
  AppState: {
    get currentState() {
      return mocks.appState;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mocks.appStateListeners.add(listener);
      return {
        remove: () => {
          mocks.appStateListeners.delete(listener);
          mocks.appStateRemove();
        },
      };
    },
  },
}));

const { createMobileOnlineSignal } = await import("./mobileOnlineSignal");
const { configureMobileReachability } = await import("./netInfoReachability");
const { siglaApiOrigin } = await import("../api/siglaOrigins");
/** 模块求值完、还没有任何订阅时 configure 的调用次数（应为 0：配置走显式调用，不靠 import 副作用）。 */
const configureCallsAtImport = mocks.netInfoConfigure.mock.calls.length;

beforeEach(() => {
  mocks.netInfoListeners.clear();
  mocks.netInfoUnsubscribe.mockClear();
  mocks.appStateListeners.clear();
  mocks.appStateRemove.mockClear();
  mocks.appState = "active";
});

describe("mobileOnlineSignal", () => {
  it("netinfo 未回放状态时按在线（未知不等于离线）", () => {
    const signal = createMobileOnlineSignal();
    expect(signal.getSnapshot()).toBe(true);

    signal.subscribe(() => undefined);
    mocks.emitNetInfo(null);
    expect(signal.getSnapshot()).toBe(true);
  });

  it("netinfo 报不可达 → offline；恢复 → online，且每次变化都通知订阅方", () => {
    const signal = createMobileOnlineSignal();
    const listener = vi.fn();
    signal.subscribe(listener);

    mocks.emitNetInfo(false);
    expect(signal.getSnapshot()).toBe(false);

    mocks.emitNetInfo(true);
    expect(signal.getSnapshot()).toBe(true);

    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("AppState 进后台 → offline；回前台 → online", () => {
    const signal = createMobileOnlineSignal();
    const listener = vi.fn();
    signal.subscribe(listener);

    mocks.emitAppState("background");
    expect(signal.getSnapshot()).toBe(false);

    mocks.emitAppState("active");
    expect(signal.getSnapshot()).toBe(true);

    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("只认 background：inactive（来电横幅 / 控制中心）仍算在线", () => {
    const signal = createMobileOnlineSignal();
    signal.subscribe(() => undefined);

    mocks.emitAppState("inactive");
    expect(signal.getSnapshot()).toBe(true);
  });

  it("两个条件都恢复才 online：后台 + 不可达时任一恢复都不算在线", () => {
    const signal = createMobileOnlineSignal();
    signal.subscribe(() => undefined);

    mocks.emitNetInfo(false);
    mocks.emitAppState("background");
    expect(signal.getSnapshot()).toBe(false);

    mocks.emitNetInfo(true);
    expect(signal.getSnapshot()).toBe(false);

    mocks.emitAppState("active");
    expect(signal.getSnapshot()).toBe(true);
  });

  it("最后一个订阅方退订后解掉 netinfo / AppState 监听，且不再通知", () => {
    const signal = createMobileOnlineSignal();
    const listener = vi.fn();
    const unsubscribe = signal.subscribe(listener);

    unsubscribe();

    expect(mocks.netInfoListeners.size).toBe(0);
    expect(mocks.appStateListeners.size).toBe(0);
    expect(mocks.netInfoUnsubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.appStateRemove).toHaveBeenCalledTimes(1);

    mocks.emitAppState("background");
    expect(listener).not.toHaveBeenCalled();
  });

  it("退订后保留已知离线段：runtime 重建不会把离线态打回在线", () => {
    const signal = createMobileOnlineSignal();
    const unsubscribe = signal.subscribe(() => undefined);
    mocks.emitNetInfo(false);
    unsubscribe();

    mocks.emitNetInfo(false);
    expect(signal.getSnapshot()).toBe(false);

    const listener = vi.fn();
    signal.subscribe(listener);
    expect(signal.getSnapshot()).toBe(false);
  });
});

describe("netinfo 可达性探测配置", () => {
  it("导入模块不配置：由首个 netinfo 订阅显式调用（SIG-50 R8）", () => {
    expect(configureCallsAtImport).toBe(0);
  });

  it("指到当前网络第一方 API 的 /version，按 response.ok 判可达，超时与间隔取库默认", async () => {
    createMobileOnlineSignal().subscribe(() => undefined);
    expect(mocks.netInfoConfigure).toHaveBeenCalled();
    const config = mocks.netInfoConfigure.mock.calls[0]![0] as {
      reachabilityUrl: string;
      reachabilityMethod: string;
      reachabilityTest: (response: { ok: boolean }) => Promise<boolean>;
    };

    expect(config.reachabilityUrl).toBe(`${siglaApiOrigin()}/version`);
    expect(new URL(config.reachabilityUrl).pathname).toBe("/version");
    // `/version` 只收 GET（HEAD 回 405）；库默认是 HEAD，必须显式覆盖。
    expect(config.reachabilityMethod).toBe("GET");
    // 只覆盖上面三项：请求超时与探测间隔不传，取库默认（15s / 5s / 60s）。
    expect(Object.keys(config).sort()).toEqual([
      "reachabilityMethod",
      "reachabilityTest",
      "reachabilityUrl",
    ]);
    await expect(config.reachabilityTest({ ok: true })).resolves.toBe(true);
    await expect(config.reachabilityTest({ ok: false })).resolves.toBe(false);
  });

  it("configure 早于任何 netinfo 订阅：configure 会重建全局 state，后置会让已挂监听静默失效", () => {
    createMobileOnlineSignal().subscribe(() => undefined);

    expect(mocks.netInfoConfigure.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.netInfoAddEventListener.mock.invocationCallOrder[0]!,
    );
  });

  it("探测目标跟随第一方 API origin（开发期覆盖值也走这一处）", () => {
    configureMobileReachability("http://127.0.0.1:8787");
    const config = mocks.netInfoConfigure.mock.lastCall![0] as { reachabilityUrl: string };
    expect(config.reachabilityUrl).toBe("http://127.0.0.1:8787/version");
  });
});
