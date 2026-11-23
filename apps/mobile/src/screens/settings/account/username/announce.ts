// 读屏播报单门（SIGLA-1632）：iOS VoiceOver 只认 `announceForAccessibility`，Android 同时有
// liveRegion；可见文案仍由各组件渲染，这里只负责把「异步结果已变化」播报出去。
import { AccessibilityInfo } from "react-native";

export function announce(message: string): void {
  AccessibilityInfo.announceForAccessibility(message);
}
