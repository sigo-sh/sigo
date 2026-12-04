import {
  getPermissionsAsync,
  IosAllowsPreviews,
  IosAuthorizationStatus,
  type NotificationPermissionsStatus,
} from "expo-notifications";
import { useEffect, useState } from "react";
import { AppState, Linking, Platform } from "react-native";

// 「等你处理」行：锁屏是否显示问题摘要交给系统（ADR-0007），这里只显示系统当前的授权与预览设置。

/** 系统通知设置折成一行文字；iOS 带预览设置，Android 只有允许与否。 */
export function notificationStatusText(permissions: NotificationPermissionsStatus): string {
  const ios = permissions.ios;
  if (ios) {
    if (ios.status === IosAuthorizationStatus.DENIED) return "Notifications off";
    if (ios.status === IosAuthorizationStatus.NOT_DETERMINED)
      return "Notifications not allowed yet";
    if (ios.allowsPreviews === IosAllowsPreviews.ALWAYS) return "Show issue summary on lock screen";
    if (ios.allowsPreviews === IosAllowsPreviews.WHEN_AUTHENTICATED)
      return "Show issue summary when unlocked";
    if (ios.allowsPreviews === IosAllowsPreviews.NEVER) return "Don't show issue summaries";
    return "Notifications enabled";
  }
  if (permissions.granted) return "Notifications enabled";
  return permissions.canAskAgain ? "Notifications not allowed yet" : "Notifications off";
}

/** 系统通知状态；回到前台时重读（用户可能刚从系统设置回来）。读到前为 undefined。 */
export function useNotificationStatus(): string | undefined {
  const [status, setStatus] = useState<string>();
  useEffect(() => {
    let current = true;
    function read() {
      getPermissionsAsync().then(
        (permissions) => {
          if (current) setStatus(notificationStatusText(permissions));
        },
        () => {
          // 读不到系统状态：保留上次的文字。
        },
      );
    }
    read();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") read();
    });
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return status;
}

/**
 * 打开系统里 Sigo 的通知设置。iOS 用 `UIApplicationOpenNotificationSettingsURLString`（iOS 15.4+）直达
 * 通知页；打不开时（或 Android）退回 App 设置页。
 */
export async function openNotificationSettings(): Promise<void> {
  if (Platform.OS === "ios") {
    try {
      await Linking.openURL("app-settings:notifications");
      return;
    } catch {
      // 系统不认这个地址：退回 App 设置页。
    }
  }
  await Linking.openSettings();
}
