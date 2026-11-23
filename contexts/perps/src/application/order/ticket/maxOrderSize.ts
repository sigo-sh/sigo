/**
 * `resolveMaxOrderSize` —— 下单区「该方向最大可下量」的**唯一口径**（base coin）。
 *
 * 两条互斥来源，判据只有 reduce-only 一个：
 * - 普通单：HL 服务端逐方向额度 `activeAssetData.maxTradeSzs[side]`（SIGLA-70，限价挂被动侧时换算）
 * - reduce-only：该方向的可减量 `Position.reduceOnlyMaxSize(side)`——服务端额度**整体不参与**
 *   （官方逐字见 `Position.reduceOnlyMaxSize` 注释；SIGLA-65）
 *
 * Max 一栏、滑杆分母、超量门控三处共用本函数，避免各消费点各写一遍（本 bug 的成因正是三处裸调
 * `capacity.maxSizeFor`，reduce-only 一条都没接）。
 */
import BigNumber from "bignumber.js";

import type { Position } from "../../../domain/entities/Position";
import type { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderSide } from "../../../domain/value-objects/orderDraftTypes";

export interface MaxOrderSizeInput {
  readonly side: OrderSide;
  readonly reduceOnly: boolean;
  /** 逐方向额度；未连钱包 / 首帧未到时缺省 → 普通单 Max 归 0（镜像官方 `?? 0`）。 */
  readonly capacity?: TradeCapacity;
  /** 该 coin 的现有持仓；无仓 → reduce-only Max 归 0。 */
  readonly position?: Position;
  /** 用户限价（市价 / 条件单为 null）：仅普通单的被动侧换算用。 */
  readonly limitPrice?: string | null;
}

export function resolveMaxOrderSize(input: MaxOrderSizeInput): BigNumber {
  if (input.reduceOnly) {
    return input.position?.reduceOnlyMaxSize(input.side) ?? new BigNumber(0);
  }
  return input.capacity?.maxSizeFor(input.side, input.limitPrice) ?? new BigNumber(0);
}
