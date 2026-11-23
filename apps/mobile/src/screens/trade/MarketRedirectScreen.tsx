// deeplink / 通知 → 交易定位串入口（ADR-0180）：kernel 分类后在这里按 kind 一处派发；定位串的规范化 /
// 回落归各 context reconciler（perp 大小写 / `-USD` 后缀、spot 定位串、outcome slug）。
// URL 只负责派发，Trade 屏状态仍由壳级 target + 各 context 独立 active store 驱动。
import { useLocalSearchParams } from "expo-router";

import { marketRouteTarget } from "./market-redirect/marketRouteTarget";
import { NotificationMarketScreen } from "./market-redirect/NotificationMarketScreen";
import { OpenTradeSurface } from "./market-redirect/OpenTradeSurface";
import { OutcomeLocatorScreen } from "./OutcomeLocatorScreen";

export function MarketRedirectScreen() {
  const { coin, protocol } = useLocalSearchParams<{
    coin?: string | string[];
    protocol?: string;
  }>();
  const target = marketRouteTarget(coin);
  switch (target.kind) {
    case "perp":
    case "spot":
      return protocol === "1" ? (
        <NotificationMarketScreen target={target} />
      ) : (
        <OpenTradeSurface target={target} />
      );
    case "outcome":
      return <OutcomeLocatorScreen locator={target.locator} />;
    default: {
      const exhaustive: never = target;
      return exhaustive;
    }
  }
}
