// 未读标题：未读用前景色加粗（iOS 700，Android M3 500），已读用 400 + muted。
// 字重差异是排版规范（Apple HIG / Material 3），不是色值；颜色只走 token。
import type { ReactNode } from "react";
import { Text, type StyleProp, type TextStyle } from "react-native";

import { useMobilePlatform, type MobilePlatform } from "../../../platform/theme/themeState.ts";

/** 未读读屏片段；拼进所在行的 accessibilityLabel。 */
export const UNREAD_LABEL = "未读";

/** 未读时返回「未读」，否则空串；调用点 `filter(Boolean)` 后拼接。 */
export function unreadLabel(unread: boolean): string {
  return unread ? UNREAD_LABEL : "";
}

export function unreadTitleClassName(unread: boolean, platform: MobilePlatform): string {
  if (!unread) return "font-normal text-muted-foreground";
  return `${platform === "android" ? "font-medium" : "font-bold"} text-foreground`;
}

interface UnreadTitleProps {
  unread: boolean;
  children: ReactNode;
  /** 只收布局与字号档（flex / text-title …），字重与颜色归本件。 */
  className?: string;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
}

export function UnreadTitle({
  unread,
  children,
  className,
  numberOfLines,
  style,
}: UnreadTitleProps) {
  const platform = useMobilePlatform();
  return (
    <Text
      numberOfLines={numberOfLines}
      className={`${unreadTitleClassName(unread, platform)} ${className ?? ""}`}
      style={style}
    >
      {children}
    </Text>
  );
}
