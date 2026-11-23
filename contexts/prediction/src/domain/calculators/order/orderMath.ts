/**
 * orderMath — 下单草稿的写端派生（纯 calculator，全程 BigNumber）。
 *
 * 镜像 Polymarket CLOB 的下单语义（判官 = docs.polymarket.com，非 HL 文档）：
 * - 价 ∈ 0..1 = $/share；赢家每股结算 $1、输家 $0（CTF 全额抵押）→ 全赢回报 = shares × $1。
 * - **tick size 是 per-market 运行时值、不是常量**：官方取值含 `0.1/0.01/0.001/0.0001`，且实测存在
 *   `0.0025`（World Cup to-advance / moneyline / spreads / totals）——**连官方 SDK 的 `TickSize` 联合
 *   类型都没覆盖它**。故本模块只收「运行时传入的 tick」，不认任何字面量档位。
 *   官方原话：「You should always fetch the tick size rather than assuming a value」，
 *   用错 tick 直接被拒单。见 https://docs.polymarket.com/api-reference/market-data/get-tick-size
 *
 * ⚠️ 价格合法区间的**开闭**官方文档未写明（只说 "priced between $0.00 and $1.00"）。0 / 1 是退化价
 * （白送 / 零回报），故取保守闭区间 `[tick, 1 − tick]`；此为**有据的保守取值、非文档事实**，
 * Phase-2b spike 实测后回填（见 ADR-0065 Addendum 3）。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel";

const ONE = new BigNumber(1);
const ZERO = new BigNumber(0);
export const CENTS_PER_DOLLAR = 100;

/** 买入成本（Total）= shares × 价。 */
export function orderCost(shares: Numeric, price: Numeric): BigNumber {
  return safeBN(shares).times(safeBN(price));
}

/**
 * 由现金金额反推 shares = 金额 ÷ 价。
 * 价 ≤ 0 → 0（防除零 / 除负：退化价下「这笔钱能买多少股」无意义，回 0 让 UI 显示空而非 Infinity）。
 */
export function sharesFromAmount(amount: Numeric, price: Numeric): BigNumber {
  const unitPrice = safeBN(price);
  if (unitPrice.lte(ZERO)) return ZERO;
  return safeBN(amount).div(unitPrice);
}

/** 全赢回报（To win）= shares × $1——赢家每股恰兑 $1。 */
export function payoutIfWin(shares: Numeric): BigNumber {
  return safeBN(shares).times(ONE);
}

/**
 * 挂单成交比例（0..1）= 已成交 ÷ 原始下单量。
 * 原始量 ≤ 0（脏值 / 空单）→ 0（防除零：一张 size=0 的单谈不上「成交了几成」）。
 * 结果**不夹上限**：正常数据恒 ≤ 1，若线上返回 matched>original（不该发生）宁可如实透出反常值，
 * 不静默夹成 1 掩盖数据 bug——UI 用它算进度条时自行 clamp 显示宽度。
 */
export function filledFraction(matched: Numeric, original: Numeric): BigNumber {
  const total = safeBN(original);
  if (total.lte(ZERO)) return ZERO;
  return safeBN(matched).div(total);
}

/**
 * 把价对齐到 market 的 tick 网格：就近舍入到 tick 的整数倍，再夹进 `[tick, 1 − tick]`。
 * tick ≤ 0（未到位 / 脏值）→ 原样返回（调用方自行守卫，此处不臆造网格）。
 */
export function roundPriceToTick(price: Numeric, tickSize: Numeric): BigNumber {
  const tick = safeBN(tickSize);
  if (tick.lte(ZERO)) return safeBN(price);
  const snapped = safeBN(price).div(tick).integerValue(BigNumber.ROUND_HALF_UP).times(tick);
  return clampPriceToTick(snapped, tick);
}

/** 夹进合法价区间 `[tick, 1 − tick]`（见文件头 ⚠️：区间开闭为保守取值、待 spike 核）。 */
export function clampPriceToTick(price: Numeric, tickSize: Numeric): BigNumber {
  const tick = safeBN(tickSize);
  if (tick.lte(ZERO)) return safeBN(price);
  const min = tick;
  const max = ONE.minus(tick);
  const value = safeBN(price);
  if (value.lt(min)) return min;
  if (value.gt(max)) return max;
  return value;
}

/** 价是否已落在 tick 网格上且在合法区间内（草稿可提交的价格前提）。 */
export function isPriceOnTick(price: Numeric, tickSize: Numeric): boolean {
  const tick = safeBN(tickSize);
  if (tick.lte(ZERO)) return false;
  const value = safeBN(price);
  if (value.lt(tick) || value.gt(ONE.minus(tick))) return false;
  return value.div(tick).modulo(ONE).isZero();
}

/**
 * 限价输入框（美分文本）的输入期闸——ADR-0140 决策 7 例外条款（SIGLA-810）。
 *
 * 只挡**超精度的小数位**，不做满网格校验：Polymarket tick 存在 `0.0025` 这类非十进制幂
 * 档位（见文件头），逐字敲一个最终合法的价（如 `62.5` 敲成 `62.25`）中途必经非网格值
 * （`62.2`），若按「是否落网格」逐字拦截会把正常打字拦断。网格精确性仍留给提交期
 * `isPriceOnTick` + 失焦 `roundPriceToTick`（AC3：`Limit price must align to…` 保留，
 * 覆盖「小数位数对但不在网格上」与「tick 中途变化、已输入值变非法」两种输入闸罩不到的路径）。
 *
 * tick ≤ 0（未到位 / 脏值）→ 放行不拦：调用方（`useOrderDraft`）已把这类 tick 归一成
 * `null`，闸对 `null` 恒放行——tick 未知时闸判不了合法性，一刀切会变成「加载期什么都打不进去」。
 */
export function isLimitCentsInputWithinTickPrecision(
  centsText: string,
  tickSize: Numeric | null,
): boolean {
  if (tickSize === null) return true;
  const tick = safeBN(tickSize);
  if (tick.lte(ZERO)) return true;
  const dotIndex = centsText.indexOf(".");
  const typedDecimals = dotIndex === -1 ? 0 : centsText.length - dotIndex - 1;
  const maxDecimals = tick.times(CENTS_PER_DOLLAR).decimalPlaces() ?? 0;
  return typedDecimals <= maxDecimals;
}
