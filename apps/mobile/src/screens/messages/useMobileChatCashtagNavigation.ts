// 币种标签的点击动作（SIG-251）：私信 / 群聊共用同一份判定与跳转。
// 候选与「这个币在不在」都复用 market selector 的同一份读模型（perps multiverse + spot markets）；
// 不在清单里的符号（含行情元数据还没到）保持普通文字不可点。跳转走交易面同一个活跃市场入口。
import { useRouter } from "expo-router";

import type { Entity } from "@sigla/chat-kernel";
import { useAllPerpMarkets } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useSpotMarkets } from "@sigla/spot";
import { spotMarketLocator } from "@sigla/spot/shell";
import { resolveCashtagTradeTarget, type CashtagMarketIndex } from "@sigla/unified-search";

import { useTradeTargetSelection } from "../../platform/market-picker/tradeTarget";

export interface ChatCashtagNavigation {
  /** 这条 entity 能不能点：链接恒可点；币种要看它在当前网络的 perps / spot 清单里。 */
  readonly isOpenable: (entity: Entity) => boolean;
  readonly open: (entity: Entity) => void;
}

export function useChatCashtagNavigation(): ChatCashtagNavigation {
  const router = useRouter();
  const tradeTarget = useTradeTargetSelection();
  const { markets } = useAllPerpMarkets();
  const { markets: spotMarkets } = useSpotMarkets(ACTIVE_MARKET_DATA_DEMAND);
  const index: CashtagMarketIndex = {
    perpCoins: markets.map((market) => market.coin),
    spotLocators: spotMarkets.map((market) => spotMarketLocator(market, spotMarkets)),
  };

  return {
    isOpenable: (entity) =>
      entity.kind !== "cashtag" || resolveCashtagTradeTarget(entity.symbol, index) !== null,
    open: (entity) => {
      if (entity.kind !== "cashtag") return;
      const target = resolveCashtagTradeTarget(entity.symbol, index);
      if (target === null) return;
      tradeTarget.open(target, { openTrade: () => router.navigate("/(tabs)/trade") });
    },
  };
}
