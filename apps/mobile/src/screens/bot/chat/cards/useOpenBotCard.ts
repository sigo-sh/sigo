// 执行 `botCardHref` 的结果（SIGLA-1654）：先写壳级交易目标，再按 method 跳，最后发持仓滚动意图。
// 卡片渲染（SIGLA-1657）点按时调用；非法卡片在映射处已是 null，这里不再兜底。
import { useRouter } from "expo-router";

import { useTradeTargetSelection } from "../../../../platform/market-picker/tradeTarget";
import { useRequestTradePositionsScroll } from "../../../../platform/navigation/tradePositionsScrollIntent";
import type { BotCardRoute } from "./botCardHref";

export function useOpenBotCard(): (route: BotCardRoute) => void {
  const router = useRouter();
  const requestPositionsScroll = useRequestTradePositionsScroll();
  const tradeTarget = useTradeTargetSelection();
  return (route) => {
    const go = () =>
      route.method === "push" ? router.push(route.href) : router.navigate(route.href);
    if (route.target === undefined) go();
    else tradeTarget.open(route.target, { openTrade: go });
    if (route.scrollToPositions) requestPositionsScroll();
  };
}
