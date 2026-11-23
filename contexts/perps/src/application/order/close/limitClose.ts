import BigNumber from "bignumber.js";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import { resolveCloseSize, type CloseAmount } from "../submit/OrderSubmission";

export type LimitClosePlan = CloseAmount & {
  readonly position: Position;
  readonly market: PerpMarket;
  /** 限价（用户输入，未格式化）。 */
  readonly price: string;
};

/**
 * 限价平仓单参数 —— 反向 reduceOnly GTC 限价单（vs 市价平仓的 IOC）。
 * 数量解析复用 `resolveCloseSize`（与弹窗展示同源）；价格非正 / 无可平仓位 → null 交 caller 守卫。
 */
export function buildLimitCloseVars(plan: LimitClosePlan): PlaceOrderVars | null {
  const { position, market, price } = plan;
  if (position.isFlat || !new BigNumber(price).gt(0)) return null;
  const sizeBN = resolveCloseSize(position, plan);
  if (sizeBN.lte(0)) return null;

  // 限价按**平仓方向**规整——卖出平仓向上取，不会因规整而少收（ADR-0134 决策 1）。
  const side = position.exitSide;
  return {
    kind: "limit",
    market,
    side,
    size: market.formatSize(sizeBN),
    price: market.roundToValidTick(price, side),
    tif: "Gtc",
    reduceOnly: true,
  };
}
