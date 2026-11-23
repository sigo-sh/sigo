// 交易页上区两列的高度预算（SIGLA-591）——盘口列高的唯一输入源（档数由列内档位槽实测推出，见 BookSideSlot）。
import { useState } from "react";
import type { LayoutChangeEvent } from "react-native";

/** 两列容器的 `pt-3`：ScrollView 视口高减掉它才是两列真正能用的高度。 */
const VIEWPORT_TOP_PADDING = 12;

export interface BookColumnBudget {
  /** min(上区可用高, 下单卡当前高)；两者任一未测出时为 undefined（盘口此时渲染骨架）。 */
  readonly columnBudget: number | undefined;
  /** 挂在上区 `ScrollView` 上：它的 layout 高度就是上区视口高，不必手抄 inset / tab bar / header 常量。 */
  readonly onViewportLayout: (event: LayoutChangeEvent) => void;
  /** 挂在下单卡根节点上（要求两列容器 `items-start`，否则卡片会被拉伸成盘口的高度）。 */
  readonly onOrderFormLayout: (event: LayoutChangeEvent) => void;
}

/**
 * 高度权威是**下单卡当前高**，不是 viewport：卡片高度由内容决定，而 viewport 在 iPhone 17
 * 上比它高一百多 pt，拿 viewport 当权威两列底边会歪。取 min 只为兜住小屏——SE 上区可用高
 * 小于卡片高时，卡片自身就装不下，盘口不能再按卡片高排。
 *
 * **每次 `onLayout` 都采纳，盘口实时跟着下单卡变**：切 Limit/Market、勾 TP/SL、Reduce only、
 * 错误提示出现都会改变卡片高度，盘口档数随之增减，两列底边始终齐平。
 *
 * 这是对 SIGLA-591 原设计的推翻。原设计只认每次挂载后的第一次上报（「基线」），理由是
 * 中缝价作为视觉锚点不该跳；代价是卡片一旦变矮到基线以下，盘口就挂在外面下不来——实测
 * 切到无 TP/SL 的短卡态时盘口比卡片长约 48pt。两害相权，底边齐平优先于中缝不跳。
 *
 * `items-start` 必须保留：换回 `items-stretch` 的话卡片会被拉伸成盘口的高度，这里量到的就
 * 不再是卡片自己的高度，而是盘口高度——测量回路自反，跟随失效。
 *
 * 🔴 **状态必须挂在 `TradeScreen`（屏级），不能挂在 perps / spot 各自的 surface 里**：挂在
 * surface 里的话每次切 kind 都从 `undefined` 重新量，盘口整块退回骨架 ——这正是切面时那几帧
 * 空盘口。挂在屏级则新 surface 首帧就有一个上一档的预算可用，`onLayout` 一到立即被纠正；
 * 预算是布局量不是金融量，「先按上一档排、下一帧纠正」远好过「空着」。
 */
export function useBookColumnBudget(): BookColumnBudget {
  const [viewportHeight, setViewportHeight] = useState<number>();
  const [orderFormHeight, setOrderFormHeight] = useState<number>();

  const onViewportLayout = (event: LayoutChangeEvent): void => {
    setViewportHeight(event.nativeEvent.layout.height);
  };

  const onOrderFormLayout = (event: LayoutChangeEvent): void => {
    setOrderFormHeight(event.nativeEvent.layout.height);
  };

  const columnBudget =
    viewportHeight === undefined || orderFormHeight === undefined
      ? undefined
      : Math.min(viewportHeight - VIEWPORT_TOP_PADDING, orderFormHeight);

  return { columnBudget, onViewportLayout, onOrderFormLayout };
}
