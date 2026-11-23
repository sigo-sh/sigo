import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  type AppearanceListener = (preferences: { colorScheme: string | null }) => void;
  type AppStateListener = (state: string) => void;
  return {
    storage: { getItem: vi.fn(), setItem: vi.fn() },
    osScheme: null as string | null,
    override: null as string | null,
    appearanceListeners: [] as AppearanceListener[],
    appStateListeners: [] as AppStateListener[],
    emitAppearance(scheme: string | null) {
      mocks.osScheme = scheme;
      mocks.appearanceListeners.forEach((listener) =>
        listener({ colorScheme: mocks.override ?? scheme }),
      );
    },
    emitAppState(state: string) {
      mocks.appStateListeners.forEach((listener) => listener(state));
    },
  };
});

vi.mock("expo-sqlite/kv-store", () => ({
  Storage: mocks.storage,
}));
vi.mock("react-native", () => ({
  Appearance: {
    // RN 语义：设过 override 后 getColorScheme() 返回的是 override，读不回真 OS 值。
    getColorScheme: () => mocks.override ?? mocks.osScheme,
    // RN 0.87 起清 override 的写法是 `'auto'`（`'unspecified'` 废弃，0.86 时代的写法）。这里照此建模：
    // `'auto'` = 清空、回读真系统值，而不是存成一个名为 "auto" 的 override。
    setColorScheme: (scheme: string) => {
      mocks.override = scheme === "auto" ? null : scheme;
    },
    addChangeListener: (listener: (p: { colorScheme: string | null }) => void) => {
      mocks.appearanceListeners.push(listener);
      return { remove: vi.fn() };
    },
  },
  AppState: {
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mocks.appStateListeners.push(listener);
      return { remove: vi.fn() };
    },
  },
}));

async function loadRuntime() {
  vi.resetModules();
  const state = await import("./themeState");
  const runtime = await import("./themeRuntime");
  return { ...state, ...runtime };
}

beforeEach(() => {
  mocks.storage.getItem.mockReset().mockResolvedValue(null);
  mocks.storage.setItem.mockReset().mockResolvedValue(undefined);
  mocks.osScheme = null;
  mocks.override = null;
  mocks.appearanceListeners.length = 0;
  mocks.appStateListeners.length = 0;
});

describe("hydration", () => {
  it("无持久值 → system 档，且 hydrated 放行 bootstrap", async () => {
    mocks.osScheme = "light";
    const m = await loadRuntime();
    await m.startMobileThemeRuntime();
    expect(m.useMobileThemeStore.getState().preference).toBe("system");
    expect(m.useMobileThemeStore.getState().resolved).toBe("light");
    expect(m.useMobileThemeStore.getState().hydrated).toBe(true);
  });

  it("有持久值 → 恢复该档并忽略 OS", async () => {
    mocks.osScheme = "dark";
    mocks.storage.getItem.mockResolvedValue("light");
    const m = await loadRuntime();
    await m.startMobileThemeRuntime();
    expect(m.useMobileThemeStore.getState().preference).toBe("light");
    expect(m.useMobileThemeStore.getState().resolved).toBe("light");
  });

  it("非法持久值 → 安全降级 system，不卡 bootstrap", async () => {
    mocks.osScheme = "dark";
    mocks.storage.getItem.mockResolvedValue("solarized");
    const m = await loadRuntime();
    await m.startMobileThemeRuntime();
    expect(m.useMobileThemeStore.getState().preference).toBe("system");
    expect(m.useMobileThemeStore.getState().resolved).toBe("dark");
    expect(m.useMobileThemeStore.getState().hydrated).toBe(true);
  });

  it("storage 读抛错 → 仍然放行 bootstrap 并降级 system", async () => {
    mocks.osScheme = "light";
    mocks.storage.getItem.mockRejectedValue(new Error("SecureStore unavailable"));
    const m = await loadRuntime();
    await expect(m.startMobileThemeRuntime()).resolves.toBeUndefined();
    expect(m.useMobileThemeStore.getState().preference).toBe("system");
    expect(m.useMobileThemeStore.getState().resolved).toBe("light");
    expect(m.useMobileThemeStore.getState().hydrated).toBe(true);
  });

  it("hydration 完成前 hydrated 为 false（不放行可能以错误主题闪现的导航树）", async () => {
    const m = await loadRuntime();
    expect(m.useMobileThemeStore.getState().hydrated).toBe(false);
  });
});

describe("system 档跟随 OS appearance", () => {
  it("OS light↔dark 变化即时生效", async () => {
    mocks.osScheme = "light";
    const m = await loadRuntime();
    await m.startMobileThemeRuntime();
    expect(m.useMobileThemeStore.getState().resolved).toBe("light");
    mocks.emitAppearance("dark");
    expect(m.useMobileThemeStore.getState().resolved).toBe("dark");
    mocks.emitAppearance("light");
    expect(m.useMobileThemeStore.getState().resolved).toBe("light");
  });

  it("回前台时补读一次 OS appearance（RN 后台期的 trait 变化可能不发事件）", async () => {
    mocks.osScheme = "light";
    const m = await loadRuntime();
    await m.startMobileThemeRuntime();
    mocks.osScheme = "dark";
    expect(m.useMobileThemeStore.getState().resolved).toBe("light");
    mocks.emitAppState("active");
    expect(m.useMobileThemeStore.getState().resolved).toBe("dark");
  });
});

describe("setMobileThemePreference", () => {
  it("显式 dark 后 OS 变 light 不影响 App", async () => {
    mocks.osScheme = "light";
    const m = await loadRuntime();
    await m.startMobileThemeRuntime();
    m.setMobileThemePreference("dark");
    expect(m.useMobileThemeStore.getState().resolved).toBe("dark");
    mocks.emitAppearance("light");
    expect(m.useMobileThemeStore.getState().resolved).toBe("dark");
  });

  it("写持久化（kill/relaunch 后恢复的前提）", async () => {
    const m = await loadRuntime();
    await m.startMobileThemeRuntime();
    m.setMobileThemePreference("light");
    expect(mocks.storage.setItem).toHaveBeenCalledWith(m.THEME_STORAGE_KEY, "light");
  });

  it("持久化写失败不影响当前会话主题（不抛未捕获 rejection）", async () => {
    mocks.storage.setItem.mockRejectedValue(new Error("disk full"));
    const m = await loadRuntime();
    await m.startMobileThemeRuntime();
    expect(() => m.setMobileThemePreference("light")).not.toThrow();
    expect(m.useMobileThemeStore.getState().resolved).toBe("light");
  });

  it("显式档给 UIKit 挂 window override；切回 system 清掉 override 后重新读回真 OS 值", async () => {
    mocks.osScheme = "dark";
    const m = await loadRuntime();
    await m.startMobileThemeRuntime();
    m.setMobileThemePreference("light");
    expect(mocks.override).toBe("light");
    m.setMobileThemePreference("system");
    expect(mocks.override).toBe(null);
    expect(m.useMobileThemeStore.getState().resolved).toBe("dark");
  });
});
