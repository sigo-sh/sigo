import { Alert, Platform } from "react-native";

import { loadPreferences } from "./preferences.ts";

const THIS_DEVICE = Platform.OS === "ios" ? "这台 iPhone" : "这台手机";

/**
 * 「接管前确认」：开着时先问一次，确认才返回 true；关着时直接返回 true（输入即接管）。
 * 等偏好读完再判断，不在读完前按默认值放行。
 */
export async function confirmTakeover(): Promise<boolean> {
  const { confirmTakeover: ask } = await loadPreferences();
  if (!ask) return true;
  return new Promise((resolve) => {
    Alert.alert(
      `由${THIS_DEVICE}接管？`,
      "确认后接管终端并发送这次输入。",
      [
        { text: "取消", style: "cancel", onPress: () => resolve(false) },
        { text: "接管", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
