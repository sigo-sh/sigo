import BigNumber from "bignumber.js";

import { CLOSE_POSITION_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import { resolveCloseSize, type CloseAmount } from "../submit/OrderSubmission";

export type MarketClosePlan = CloseAmount & {
  readonly position: Position;
  readonly market: PerpMarket;
  /** 市价定价参考（mid）。 */
  readonly mid: string;
};

/**
 * 市价平仓单参数派生（纯函数）。
 * 平仓 = 反方向 reduceOnly 市价单（wire tif FrontendMarket，保护价 mid×(1±slippage)，见 marketOrder）。
 *
 * 滑点走**固定** `CLOSE_POSITION_MAX_SLIPPAGE_BPS`（8%），**不吃用户设置**——官方
 * 「Adjust Max Slippage」弹窗原文：Max slippage only affects market orders placed from the
 * order form；Closing positions will use max slippage of 8%（实测见 shared-kernel 滑点口径模块）。
 */
export function buildMarketCloseVars(plan: MarketClosePlan): PlaceOrderVars | null {
  const { position, market, mid } = plan;
  // 市价无法定价 / 无可平仓位 → 不臆造，交 caller 守卫
  if (position.isFlat || !new BigNumber(mid).isPositive()) return null;
  // percentage / selected size → size 唯一实现在 OrderSubmission（弹窗展示同源，防公式分叉）
  const sizeBN = resolveCloseSize(position, plan);
  // sub-lot（lot 对齐后归 0）视同无可平量 → null：紧接的 formatSize 对 0 会抛 RangeError；
  // 全平 buildBulkCloseOrders 在 flatMap 里逃逸会拖垮整批（单仓平仓另有 UI lotSize 门，此处
  // 兜底做防御）。roundSizeToLot 与 formatSize 同 ROUND_FLOOR 截断但不抛，>0 即保证 formatSize 安全。
  if (market.roundSizeToLot(sizeBN).lte(0)) return null;

  return {
    kind: "market",
    market,
    side: position.isLong ? "sell" : "buy",
    size: market.formatSize(sizeBN),
    slippageBps: CLOSE_POSITION_MAX_SLIPPAGE_BPS,
    mid,
    reduceOnly: true,
  };
}
