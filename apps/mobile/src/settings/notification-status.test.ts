import type { NotificationPermissionsStatus } from "expo-notifications";
import { describe, expect, it, vi } from "vitest";

import { notificationStatusText } from "./notification-status.ts";

// 枚举值按 expo-notifications 的类型声明（iOS UNAuthorizationStatus / UNShowPreviewsSetting）。
vi.mock("expo-notifications", () => ({
  getPermissionsAsync: vi.fn(),
  IosAuthorizationStatus: { NOT_DETERMINED: 0, DENIED: 1, AUTHORIZED: 2, PROVISIONAL: 3 },
  IosAllowsPreviews: { NEVER: 0, ALWAYS: 1, WHEN_AUTHENTICATED: 2 },
}));
vi.mock("react-native", () => ({
  AppState: { addEventListener: vi.fn() },
  Linking: { openURL: vi.fn(), openSettings: vi.fn() },
  Platform: { OS: "ios" },
}));

function ios(status: number, allowsPreviews: number | null) {
  return {
    granted: status === 2,
    canAskAgain: status === 0,
    ios: { status, allowsPreviews },
  } as unknown as NotificationPermissionsStatus;
}

function android(granted: boolean, canAskAgain: boolean) {
  return { granted, canAskAgain } as unknown as NotificationPermissionsStatus;
}

describe("「等你处理」行显示系统通知状态", () => {
  it("iOS 按系统的预览设置说明锁屏是否显示问题摘要", () => {
    expect(notificationStatusText(ios(2, 1))).toBe("锁屏显示问题摘要");
    expect(notificationStatusText(ios(2, 2))).toBe("解锁后显示问题摘要");
    expect(notificationStatusText(ios(2, 0))).toBe("不显示问题摘要");
  });

  it("iOS 未授权或拒绝时说明通知没开", () => {
    expect(notificationStatusText(ios(0, null))).toBe("尚未允许通知");
    expect(notificationStatusText(ios(1, null))).toBe("通知已关闭");
  });

  it("Android 只有允许与否", () => {
    expect(notificationStatusText(android(true, true))).toBe("已允许通知");
    expect(notificationStatusText(android(false, true))).toBe("尚未允许通知");
    expect(notificationStatusText(android(false, false))).toBe("通知已关闭");
  });
});
