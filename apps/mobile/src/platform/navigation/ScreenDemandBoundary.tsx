/**
 * ScreenDemandBoundary —— 壳级唯一的失焦闸（ADR-0130 决策 1，退役的 `TradeDisplayBoundary` 的泛化版）。
 *
 * focus × AppState × sheet 遮挡三信号 → `{ display, data }` 两根轴。sheet 这一路读的是**实际盖满**
 * （`useIsSheetOccludingScreen`，ADR-0148），不是「开着」——半高 sheet 背后的页面看得见，就得保持实时。所有 tab 屏各包一层：
 * 屏与其子树**常驻不卸载**，失焦只断数据（决策 3——用卸载来断数据是拿结果的副作用当意图，
 * 代价是切回冷启 25–32 commit，还丢滚动位置与输入态）。
 *
 * 用 `display:none` 之外的自定义可见性状态机是明令不做的（决策 4）：容器已经给了路由状态，
 * 这里只把它翻译成需求，不造第二份真相源。
 */
import type { ReactNode } from "react";
import { useIsFocused } from "expo-router/react-navigation";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  DATA_ONLY_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
} from "@sigla/shared-kernel";

import { useIsSheetOccludingScreen } from "../../ui";
import { useIsAppActive } from "./appForeground";
import { ScreenDemandContext } from "./screenDemandContext";

/** 只描述当前屏的需求；sheet body 由 `Sheet` 另给需求（不继承「被盖满」暂停），根部 Chase 不在边界内。 */
export function ScreenDemandBoundary({ children }: { readonly children: ReactNode }) {
  const focused = useIsFocused();
  const appActive = useIsAppActive();
  const sheetOccluding = useIsSheetOccludingScreen();
  // 三个信号分别落到两根轴上（ADR-0115）：sheet 盖满只停展示，不改变数据需求；
  // 真正撤订阅的是失焦与 App 进后台。
  const onScreen = focused && appActive;
  // 三档各是**模块级常量**，不是每次求值新建的对象字面量——下游 `useEffect([demand])`
  // 按身份比，这里漏一手就是失焦期间反复接线退线。
  const demand = !onScreen
    ? IDLE_MARKET_DATA_DEMAND
    : sheetOccluding
      ? DATA_ONLY_MARKET_DATA_DEMAND
      : ACTIVE_MARKET_DATA_DEMAND;
  return <ScreenDemandContext value={demand}>{children}</ScreenDemandContext>;
}
