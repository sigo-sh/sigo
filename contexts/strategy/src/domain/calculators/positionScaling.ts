import BigNumber from "bignumber.js";

import { floorHlSizeToLot } from "@sigla/shared-kernel/server";

import { toLedger } from "../ledger/bridge";
import type { AddIntent } from "../signal/dsl";
import { riskEntrySize } from "./riskEntrySize";

// 加仓 / 减仓的数量（SIG-205，账本层 BigNumber）：回测、模拟（`SimulatedAccount`）与实盘规划（`planLiveWrites`）共用，三处同一口径。
// 数量按 HL 数量精度（szDecimals）向下截：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size

/** 减仓数量：仓位 × 百分比向下截到 lot；没给百分比（或 100）= 整仓。结果为 0 表示这次减不了（调用方记 `size_below_lot`）。 */
export function reduceSize(
  size: BigNumber,
  qtyPercent: number | undefined,
  szDecimals: number,
): BigNumber {
  if (qtyPercent === undefined) return size;
  const percent = toLedger(qtyPercent, { kind: "amount" });
  return floorHlSizeToLot(BigNumber.min(size, size.times(percent).div(100)), szDecimals);
}

export interface AddSizeInput {
  readonly intent: AddIntent;
  /** 成交价（回测、模拟）或决策价（实盘规划：信号收盘价）。 */
  readonly price: BigNumber;
  /** 含本仓未实现盈亏的权益：`percent_of_equity` 与 `risk` 的基数。 */
  readonly equity: BigNumber;
  /**
   * 本仓之外的可用保证金（现金 − 本仓逐仓保证金）：购买力上限的基数。逐仓的浮盈只留在本仓当保证金，不能拿来开新仓：
   * https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining（"isolated positions will apply unrealized pnl as
   * additional margin for the open position"）
   */
  readonly freeMargin: BigNumber;
  readonly leverage: BigNumber;
  readonly szDecimals: number;
}

/**
 * 加仓数量：写法同开仓（固定数量 / USDC 名义 / 权益百分比 / 按风险），截到购买力上限（可用保证金 × 杠杆）与 lot。
 * `risk` 没有有效止损（`riskBasis` 缺省）→ null。
 */
export function addSize({
  intent,
  price,
  equity,
  freeMargin,
  leverage,
  szDecimals,
}: AddSizeInput): BigNumber | null {
  if (intent.qtyType === "risk")
    return riskEntrySize(intent, equity, leverage, szDecimals, freeMargin);
  const qty = toLedger(intent.qty, { kind: "amount" });
  const requested =
    intent.qtyType === "fixed"
      ? qty
      : (intent.qtyType === "cash" ? qty : equity.times(qty).div(100)).div(price);
  const affordable = BigNumber.max(0, freeMargin).times(leverage).div(price);
  return floorHlSizeToLot(BigNumber.min(requested, affordable), szDecimals);
}
