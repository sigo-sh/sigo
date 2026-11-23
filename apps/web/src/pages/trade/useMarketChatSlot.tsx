// 市场区 Chat 页签的槽位（ADR-0284 §1，SIGLA-2319）：本市场已知没有群（`none`）时返回 undefined，宿主就不画这个页签。
// 已知状态只读预览缓存、不额外发请求——可交易市场都有资格，`none` 只会在页签被选中拉过一次后才知道。
import type { ReactNode } from "react";

import { useKnownMarketGroupState } from "@sigla/social";

import { MarketChatTab } from "./MarketChatTab";

export function useMarketChatSlot(market: string | null, active: boolean): ReactNode | undefined {
  const known = useKnownMarketGroupState(market ?? "");
  if (known === "none") return undefined;
  return <MarketChatTab market={market} active={active} />;
}
