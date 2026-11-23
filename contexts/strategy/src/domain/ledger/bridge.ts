import BigNumber from "bignumber.js";

import { floorHlSizeToLot } from "@sigla/shared-kernel/server";

import { roundPriceAgainstUser } from "./fills";

// 信号层 → 账本层的**唯一换算口**（ADR-0226 第 3 条）：脚本产出的 number（价格、数量、百分比、金额）进入账本只经这里，
// 先转 BigNumber，再按 HL 规则取整。账务出错先查这里；账本层其余函数一律不收 number。
//
// HL 规则（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size）：
// - 价格 ≤ 5 位有效数字、≤ 6 − szDecimals 位小数（perp），整数价恒合法——`fills.ts` 经 kernel 的 `formatHlPrice`
// - 数量截到 szDecimals 位——复用 kernel 的 `floorHlSizeToLot`

export type LedgerRule =
  /** 标的数量：向下截到 lot（不多买）。 */
  | { readonly kind: "size"; readonly szDecimals: number }
  /** 价格：按 HL 价格规则取整，方向对用户保守——买价向上、卖价向下。 */
  | { readonly kind: "price"; readonly szDecimals: number; readonly side: "buy" | "sell" }
  /** 无协议精度的量（百分比、USDC 金额、追踪止损的回撤距离）：只转换不取整。 */
  | { readonly kind: "amount" };

export class LedgerBridgeError extends Error {
  // 字段定义而不是构造函数里赋值：沙箱冻结了 `Error.prototype`，赋值 `this.name` 会撞上只读的继承属性（SIGLA-1870）。
  override readonly name = "LedgerBridgeError";
}

export function toLedger(value: number, rule: LedgerRule): BigNumber {
  if (!Number.isFinite(value)) {
    throw new LedgerBridgeError(`signal value must be finite, got ${String(value)}`);
  }
  // `String(number)` 是 JS 的最短往返十进制表示（0.1 + 0.2 → "0.30000000000000004"），BigNumber 从它精确起算。
  const exact = new BigNumber(String(value));
  switch (rule.kind) {
    case "amount":
      return exact;
    case "size":
      return floorHlSizeToLot(exact, rule.szDecimals);
    case "price":
      return roundPriceAgainstUser(exact, rule.szDecimals, rule.side);
  }
}
