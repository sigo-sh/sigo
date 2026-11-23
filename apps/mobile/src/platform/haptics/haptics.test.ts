// 触觉门面单测——门面是 `expo-haptics` 的唯一出入口，故这里连同「iOS/Android 分流」「偏好闸门」
// 「fire-and-forget 不外溢」三件事一起钉死。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  platform: { OS: "ios" as "ios" | "android" },
  notificationAsync: vi.fn(() => Promise.resolve()),
  impactAsync: vi.fn(() => Promise.resolve()),
  selectionAsync: vi.fn(() => Promise.resolve()),
  performAndroidHapticsAsync: vi.fn(() => Promise.resolve()),
}));

vi.mock("react-native", () => ({ Platform: mocks.platform }));
// 常量表照搬替身（`vitest.config.ts` 的 alias 已把 "expo-haptics" 指向它），只把四个原生调用
// 换成可计数的 spy——常量抄第二份就会与上游悄悄漂移，而断言恰恰是按常量值写的。
vi.mock("expo-haptics", async () => ({
  ...(await vi.importActual<typeof import("expo-haptics")>("expo-haptics")),
  notificationAsync: mocks.notificationAsync,
  impactAsync: mocks.impactAsync,
  selectionAsync: mocks.selectionAsync,
  performAndroidHapticsAsync: mocks.performAndroidHapticsAsync,
}));
vi.mock("expo-sqlite/kv-store", () => ({
  Storage: { getItem: vi.fn(() => Promise.resolve(null)), setItem: vi.fn(() => Promise.resolve()) },
}));

const { hapticError, hapticImpact, hapticSelection, hapticSuccess } = await import("./haptics");
const { setHapticsEnabled } = await import("./hapticsPreference");

beforeEach(() => {
  mocks.platform.OS = "ios";
  setHapticsEnabled(true);
  vi.clearAllMocks();
});

afterEach(() => {
  setHapticsEnabled(true);
});

describe("iOS 分流", () => {
  it("成功走 notificationAsync(Success)", () => {
    hapticSuccess();
    expect(mocks.notificationAsync).toHaveBeenCalledWith("success");
  });

  it("被拒走 Error，会话中断走 Warning", () => {
    hapticError();
    hapticError("interrupted");
    expect(mocks.notificationAsync.mock.calls).toEqual([["error"], ["warning"]]);
  });

  it("三档选择在 iOS 上都落到同一个 selectionAsync（HIG 只有一种 selection generator）", () => {
    hapticSelection();
    hapticSelection("toggleOn");
    hapticSelection("toggleOff");
    expect(mocks.selectionAsync).toHaveBeenCalledTimes(3);
    expect(mocks.performAndroidHapticsAsync).not.toHaveBeenCalled();
  });

  it("受理态走最轻的 impactAsync(Light)", () => {
    hapticImpact();
    expect(mocks.impactAsync).toHaveBeenCalledWith("light");
  });
});

describe("Android 分流", () => {
  beforeEach(() => {
    mocks.platform.OS = "android";
  });

  // 🔒 Android 官方：别用 Vibrator 造 buzzy haptics，要走 HapticFeedbackConstants 语义常量。
  it("全部走 performAndroidHapticsAsync 的语义常量，一次都不碰 iOS 三件套", () => {
    hapticSuccess();
    hapticError();
    hapticError("interrupted");
    hapticSelection("segment");
    hapticSelection("toggleOn");
    hapticSelection("toggleOff");
    hapticImpact();

    expect(mocks.performAndroidHapticsAsync.mock.calls).toEqual([
      ["confirm"],
      ["reject"],
      ["reject"],
      ["segment-tick"],
      ["toggle-on"],
      ["toggle-off"],
      ["confirm"],
    ]);
    expect(mocks.notificationAsync).not.toHaveBeenCalled();
    expect(mocks.impactAsync).not.toHaveBeenCalled();
    expect(mocks.selectionAsync).not.toHaveBeenCalled();
  });
});

describe("偏好闸门", () => {
  it("关掉开关后四个 API 全静默（门面是唯一闸门 ⇒ 全仓零触觉）", () => {
    setHapticsEnabled(false);
    hapticSuccess();
    hapticError();
    hapticSelection();
    hapticImpact();
    expect(mocks.notificationAsync).not.toHaveBeenCalled();
    expect(mocks.impactAsync).not.toHaveBeenCalled();
    expect(mocks.selectionAsync).not.toHaveBeenCalled();
    expect(mocks.performAndroidHapticsAsync).not.toHaveBeenCalled();
  });

  it("重新打开后恢复", () => {
    setHapticsEnabled(false);
    hapticSuccess();
    setHapticsEnabled(true);
    hapticSuccess();
    expect(mocks.notificationAsync).toHaveBeenCalledTimes(1);
  });
});

describe("fire-and-forget", () => {
  it("底层 reject 时不抛、不留未处理 rejection", async () => {
    const rejection = Promise.reject(new Error("haptic engine unavailable"));
    mocks.notificationAsync.mockReturnValueOnce(rejection);

    expect(() => hapticSuccess()).not.toThrow();
    // 门面已挂 .catch；这一等只是让 microtask 队列跑完，若门面漏挂就会冒 unhandled rejection。
    await expect(rejection.catch((error: unknown) => error)).resolves.toBeInstanceOf(Error);
  });

  it("底层同步抛（原生模块未注册）时也不外溢", () => {
    mocks.selectionAsync.mockImplementationOnce(() => {
      throw new Error("native module not found");
    });
    expect(() => hapticSelection()).not.toThrow();
  });
});
