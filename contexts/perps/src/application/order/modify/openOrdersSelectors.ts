/**
 * 挂单列表的纯选择器：批量撤单入参构造。
 * 筛选由宿主在这之前做完，一键撤单吃视图同一份可见行（「撤的就是看到的」）。
 */
import type { Order } from "../../../domain/entities/Order";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";

/** 单笔批量撤单入参（assetIndex 由 market 提供）。 */
export interface CancelSpec {
  readonly market: PerpMarket;
  readonly oid: number;
}

/** orders → cancel specs；coin 查不到 market 的单丢弃（无 assetIndex 不可撤）。 */
export function toCancelSpecs(
  orders: ReadonlyArray<Order>,
  byCoin: ReadonlyMap<string, PerpMarket>,
): ReadonlyArray<CancelSpec> {
  return orders.flatMap((o) => {
    const market = byCoin.get(o.coin);
    return market ? [{ market, oid: o.oid }] : [];
  });
}
