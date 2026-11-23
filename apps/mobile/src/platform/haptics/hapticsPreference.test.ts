import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  storage: {
    getItem: vi.fn((_key: string) => Promise.resolve<string | null>(null)),
    setItem: vi.fn((_key: string, _value: string) => Promise.resolve()),
    removeItem: vi.fn((_key: string) => Promise.resolve()),
  },
}));

vi.mock("expo-sqlite/kv-store", () => ({
  Storage: mocks.storage,
}));

const { isHapticsEnabled, setHapticsEnabled, useMobileHapticsStore } =
  await import("./hapticsPreference");

beforeEach(() => {
  setHapticsEnabled(true);
  mocks.storage.setItem.mockClear();
});

describe("触觉偏好", () => {
  it("默认开", () => {
    expect(isHapticsEnabled()).toBe(true);
  });

  it("关掉后非 React 读口立刻返回 false（门面在 worklet 回调里读的就是它）", () => {
    setHapticsEnabled(false);
    expect(isHapticsEnabled()).toBe(false);
    expect(useMobileHapticsStore.getState().enabled).toBe(false);
  });

  it("写 storage 的键与形态固定（换键会让老用户的选择静默丢失）", async () => {
    setHapticsEnabled(false);
    await vi.waitFor(() => expect(mocks.storage.setItem).toHaveBeenCalled());

    const [key, value] = mocks.storage.setItem.mock.calls.at(-1) ?? [];
    expect(key).toBe("sigla.mobile.haptics");
    expect(JSON.parse(value ?? "{}")).toMatchObject({ state: { enabled: false } });
  });
});
