import { View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useTradeTargetKind } from "../../platform/market-picker/tradeTarget";
import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { Screen } from "../../ui";
import { useBookColumnBudget } from "./market-data/order-book/useBookColumnBudget";
import { TradeMarketTypeTabs } from "./market-data/TradeMarketTypeTabs";
import { OutcomeBrowseScreen } from "./outcome/browse/OutcomeBrowseScreen";
import { PerpsTradeSurface } from "./PerpsTradeSurface";
import { SpotTradeSurface } from "./SpotTradeSurface";

/**
 * 交易屏 = **屏级 chrome 常驻 + body 按 market kind 换**。
 *
 * 关进被替换子树里的东西每次切 kind 都重挂，合起来就是肉眼看到的「闪一下」：
 * - `SafeAreaView`：重挂首帧拿不到 top inset（=0），整页先上移压到状态栏再弹回；
 * - mode tabs：刚点的那个 tab 自己跟着闪；
 * - 两列高度预算：从 `undefined` 重新测量，盘口整块退回骨架。
 *
 * 三者都与 market kind 无关，故一律住在本屏。
 */
export function TradeScreen() {
  // 边界包调用点、屏体零 hook（SIGLA-713 设备档实证发现的坑）：hook 若直接留在这层，
  // 抛出发生在 `ScreenErrorBoundary` 的 JSX 描述符被构造之前，逃出边界直接命中根边界，
  // 把其余 4 个常驻 tab 一起打挂。hook 必须住进真正的后代组件（`TradeScreenBody`）。
  return (
    <ScreenErrorBoundary scope="trade">
      <TradeScreenBody />
    </ScreenErrorBoundary>
  );
}

function TradeScreenBody() {
  const targetKind = useTradeTargetKind();
  const budget = useBookColumnBudget();
  return (
    <ScreenDemandBoundary>
      <Screen surface="plain">
        <SafeAreaView className="flex-1" edges={["top"]}>
          {/* 稿里 tabs 上方 8px、与市场名行之间 12px——即原先 TradeMarketHeader 的 pt-2 + mb-3。
              Trade 根页**不放**抽屉触发件（ADR-0286 §4，SIGLA-2356 裁决）：空间留给 Perps / Spot / Outcome 子 tab，
              抽屉在 Trade 上靠左缘手势打开；头像红点在 Trade 上不可见，已接受。 */}
          <View className="px-gutter pb-3 pt-2">
            <TradeMarketTypeTabs />
          </View>
          {targetKind === "spot" ? (
            <SpotTradeSurface budget={budget} />
          ) : targetKind === "outcome" ? (
            <OutcomeBrowseScreen />
          ) : (
            <PerpsTradeSurface budget={budget} />
          )}
        </SafeAreaView>
      </Screen>
    </ScreenDemandBoundary>
  );
}
