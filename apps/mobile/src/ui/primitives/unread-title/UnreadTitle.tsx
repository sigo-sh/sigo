// 未读标题：未读用前景色加粗 700（IOSInbox、AndroidInbox 画板一致），已读用 500 + muted。颜色只走 token。
import type { ReactNode } from "react";
import { Text, type StyleProp, type TextStyle } from "react-native";

/** Screen-reader snippet for unread rows; joined into the row's accessibilityLabel. */
export const UNREAD_LABEL = "Unread";

/** 未读时返回「未读」，否则空串；调用点 `filter(Boolean)` 后拼接。 */
export function unreadLabel(unread: boolean): string {
  return unread ? UNREAD_LABEL : "";
}

export function unreadTitleClassName(unread: boolean): string {
  return unread ? "font-bold text-fg" : "font-medium text-fg-muted";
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
  return (
    <Text
      numberOfLines={numberOfLines}
      className={`${unreadTitleClassName(unread)} ${className ?? ""}`}
      style={style}
    >
      {children}
    </Text>
  );
}
