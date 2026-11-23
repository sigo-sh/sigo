/**
 * `useReverseEstimate` —— 持仓行 Reverse 确认弹窗的交易摘要：实际下单量（2×）+ 反手后强平价。
 * 订阅组合（账户 / 账户模式 / ctx / 盘口）收在这里，派生走纯函数 `estimateReverse`（ADR-0101 求解器）。
 */
import { useAccountMode, useMasterAddress } from "@sigla/account";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import {
  estimateReverse,
  type ReverseEstimate,
} from "../../../application/order/close/reverseOpen";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import { useAccountSummary } from "../account/useAccountRead";
import { useAssetCtx } from "../market-data/useAssetCtx";
import { useOrderBook } from "../market-data/useOrderBook";

export interface UseReverseEstimateInput {
  readonly position: Position | null;
  readonly market: PerpMarket | null;
  /** 反手单的市价参考（与提交同源）；缺失 ⇒ 无摘要。 */
  readonly mid: string | undefined;
}

export function useReverseEstimate({
  position,
  market,
  mid,
}: UseReverseEstimateInput): ReverseEstimate | null {
  const address = useMasterAddress();
  const account = useAccountSummary(address, ACTIVE_MARKET_DATA_DEMAND).data;
  const accountMode = useAccountMode(address, ACTIVE_MARKET_DATA_DEMAND).data;
  const coin = position?.coin;
  const ctx = useAssetCtx(coin, ACTIVE_MARKET_DATA_DEMAND);
  const book = useOrderBook(coin);

  if (position === null || market === null || mid === undefined) return null;
  return estimateReverse({
    plan: { position, market, mid },
    ...(account ? { account } : {}),
    ...(accountMode ? { accountMode } : {}),
    ...(ctx ? { markPrice: ctx.markPx, midPrice: ctx.midPx } : {}),
    ...(book ? { book } : {}),
  });
}
