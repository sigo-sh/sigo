// compact 布局的 Chat 页签（ADR-0284 §3）：槽位表是纯函数、不能引 kind 分支的 hooks，
// 故按 kind 拆三个小组件，各自读活跃市场并算出市场绑定身份，再交给同一个预览渲染器。
import type { JSX } from "react";

import { useActiveOutcomeMarket } from "@sigla/outcome";
import { useActiveCoin } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketKind } from "@sigla/shared-kernel";
import { useActiveSpotMarket } from "@sigla/spot";

import { MarketChatTab } from "./MarketChatTab";

function PerpChatTab(): JSX.Element {
  const coin = useActiveCoin();
  return <MarketChatTab market={coin === undefined ? null : `perp:${coin}`} active />;
}

function SpotChatTab(): JSX.Element {
  const market = useActiveSpotMarket(ACTIVE_MARKET_DATA_DEMAND);
  return <MarketChatTab market={market === undefined ? null : `spot:${market.tokenId}`} active />;
}

function OutcomeChatTab(): JSX.Element {
  const { market } = useActiveOutcomeMarket(ACTIVE_MARKET_DATA_DEMAND);
  const outcomeMarket = market?.outcomeMarket;
  return (
    <MarketChatTab
      market={outcomeMarket === undefined ? null : `outcome:${outcomeMarket.outcomeId}`}
      active
    />
  );
}

/** 只在 compact 的 Chat 页签被选中时挂载（ResponsiveTradeLayout 负责），所以 `active` 恒 true。 */
export function ActiveMarketChatTab({ kind }: { readonly kind: MarketKind }): JSX.Element {
  if (kind === "perp") return <PerpChatTab />;
  if (kind === "spot") return <SpotChatTab />;
  return <OutcomeChatTab />;
}
