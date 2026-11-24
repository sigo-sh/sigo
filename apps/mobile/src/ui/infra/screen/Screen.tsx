// 屏根容器：声明屏型并铺底色。Herdbeat 没有 ThemeScope / 原生透明头，
// plain / chat 用 background，grouped 用 card 面；两端同一实现。
import type { ReactNode } from "react";
import { View } from "react-native";

/** `plain` / `chat` = 工作台背景；`grouped` = 设置分组的灰底（Herdbeat 用 card 面）。 */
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
  /** Berth API 兼容字段；Herdbeat 没有原生透明头，忽略。 */
  readonly underHeader?: boolean;
  readonly children: ReactNode;
}) {
  const background = surface === "grouped" ? "bg-card" : "bg-background";
  return (
    <View testID={testID} className={`flex-1 ${background} ${className ?? ""}`}>
      {children}
    </View>
  );
}
