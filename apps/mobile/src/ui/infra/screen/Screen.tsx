// 屏根容器：声明屏型并铺底色。Sigo 没有 ThemeScope / 原生透明头，
// plain / chat 用 background，grouped 用 grouped-background（iOS 设置式灰底，Android 回落 background）。
import type { ReactNode } from "react";
import { View } from "react-native";

/** `plain` / `chat` = 工作台背景；`grouped` = 设置分组的灰底（grouped-background）。 */
export type ScreenSurface = "plain" | "grouped" | "chat";

export function Screen({
  surface,
  className,
  testID,
  children,
}: {
  readonly surface: ScreenSurface;
  readonly className?: string;
  readonly testID?: string;
  /** Berth API 兼容字段；Sigo 没有原生透明头，忽略。 */
  readonly underHeader?: boolean;
  readonly children: ReactNode;
}) {
  const background = surface === "grouped" ? "bg-surface-grouped" : "bg-surface-canvas";
  return (
    <View testID={testID} className={`flex-1 ${background} ${className ?? ""}`}>
      {children}
    </View>
  );
}
