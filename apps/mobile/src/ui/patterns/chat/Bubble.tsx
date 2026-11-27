// 文字气泡：自己的靠右主色、对方的灰底；只认 `mine` 与状态，不认任何 context。
import type { ReactNode } from "react";
import { View } from "react-native";

const BUBBLE_RADIUS = "rounded-[22px]";

export function Bubble({
  mine,
  dimmed = false,
  italic = false,
  testID,
  children,
}: {
  readonly mine: boolean;
  /** 发送中：半透明。 */
  readonly dimmed?: boolean;
  /** 占位文案用斜体。 */
  readonly italic?: boolean;
  readonly testID?: string;
  readonly children: ReactNode;
}) {
  return (
    <View
      testID={testID}
      className={`gap-[8px] ${BUBBLE_RADIUS} px-gutter ${
        mine
          ? "max-w-[78%] self-end bg-fill-primary py-[10px]"
          : "max-w-[88%] self-start bg-surface-card py-[12px]"
      } ${dimmed ? "opacity-60" : ""} ${italic ? "italic" : ""}`}
    >
      {children}
    </View>
  );
}
