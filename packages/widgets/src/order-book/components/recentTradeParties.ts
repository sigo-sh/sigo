import type { Address } from "@sigla/shared-kernel";

import type { RecentTradeTraderLinks } from "../types";

/** 端口存在且至少一侧有地址时，成交行才可点。两侧都空不弹空菜单。 */
export function hasRecentTradeParties(
  trade: { readonly buyer?: Address; readonly seller?: Address },
  links: RecentTradeTraderLinks | undefined,
): boolean {
  return links !== undefined && (trade.buyer !== undefined || trade.seller !== undefined);
}
