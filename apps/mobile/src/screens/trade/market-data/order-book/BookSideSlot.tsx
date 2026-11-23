// 盘口单侧档位槽——就绪态与骨架共用同一个槽，两态切换时档位区不跳版。
import type { ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";

/**
 * `flex-1` 吃掉盘口列里除自然高部件（funding 条 / 头部 / 中缝 / 买卖比条 / grouping）之外的
 * 全部高度；asks / bids 两槽等分，故只在 ask 槽上挂 `onLayout` 就拿到单侧可用高。
 *
 * - 最优档贴中缝：ask 槽 `justify-end`、bid 槽 `justify-start`，拉伸封顶后剩下的留白落在远端。
 * - `overflow-hidden`：槽高变矮到下一次 `onLayout` 纠正档数之前那一帧，多出来的行被裁掉，
 *   不会把盘口列撑得比下单卡长。
 */
export function BookSideSlot({
  side,
  onLayout,
  children,
}: {
  readonly side: "ask" | "bid";
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly children: ReactNode;
}) {
  return (
    <View
      className={`flex-1 overflow-hidden ${side === "ask" ? "justify-end" : "justify-start"}`}
      onLayout={onLayout}
      testID={`trade-order-book-slot-${side}`}
    >
      {children}
    </View>
  );
}
