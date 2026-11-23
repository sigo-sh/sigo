/**
 * LiquidationCalculator — HL 清算价计算（纯函数）。
 *
 * HL 协议公式（gitbook /trading/liquidations）：
 *   liq_price = price - side × margin_available / position_size / (1 - l × side)
 *   l = 1 / MAINTENANCE_LEVERAGE = maintenance_margin_rate (MMR)
 *   side = +1 long / -1 short
 *   margin_available (cross)    = account_value - maintenance_margin_required
 *   margin_available (isolated) = isolated_margin - maintenance_margin_required
 *
 * 两个出口，别混：
 * - {@link solveLiquidationPrice}：**预估强平价**（下单后净持仓），镜像官方前端求解器（含初始保证金
 *   地板 + tier 自洽循环），无解返回 `null`。下单 footer 走这条。
 * - {@link calcLiquidationPrice}：gitbook 裸公式，caller 自备 `marginAvailable`。仅逐仓加减保证金
 *   预览用（它取的是**位移量**，锚在 HL 权威 `liquidationPx` 上）。
 *
 * 设计要点：
 * - caller 自己按 cross / isolated 准备 `marginAvailable`（业务边界）；本函数纯算
 * - `marginAvailable` 可为负（清算后剩余）；公式自然延伸
 * - `absSize ≤ 0` 或 `(1 - MMR × side) = 0`（数学奇异点）→ 返回 0
 * - 输出可能 < 0（极端 mmr / margin 组合）；caller 据需自行裁
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

import {
  calcMaintenanceMarginAtTier,
  calcMaintenanceMarginRate,
  resolveMarginTier,
  type MarginTier,
} from "./MMRCalculator";

/** 官方求解器的价格上界哨兵（超过即视作「无解」，见下方伪码 `r > 1e15`）。 */
const SOLVER_PRICE_CEILING = new BigNumber("1e15");

/**
 * `solveLiquidationPrice` —— 预估强平价求解器，**逐条镜像 HL 官方前端 bundle 的实现**。
 *
 * 判官不是 gitbook（只给裸公式、未定义 `price` 语义与合并语义），是官方前端那个估算函数；
 * bundle hash 会变、URL 不可引证，故此处保留**反混淆后的伪码**（ADR-0101「代价二」）：
 *
 * ```
 * function solve({markPx, floatSide, liveAccountValue, totalNtlPos, absPosition, leverage, tiers}) {
 *   if (absPosition === 0) return null
 *   const tier = tierAt(tiers, totalNtlPos)
 *   const av = Math.max(liveAccountValue, totalNtlPos / Math.min(leverage, tier.maxLeverage))
 *   for (const t of tiers) {
 *     const denom = 1 - floatSide / (2 * t.maxLeverage)
 *     const liq = markPx - floatSide * (av - mm(t, totalNtlPos)) / absPosition / denom
 *     if (liq <= 0 || liq > 1e15) continue
 *     const ntl = liq * absPosition
 *     if (ntl >= t.lowerBound && (t.upperBound === undefined || ntl < t.upperBound)) return liq
 *   }
 *   return null
 * }
 * // mm(t, ntl) = ntl / (2 × t.maxLeverage) - t.maintenanceDeduction   （维持杠杆 = 2 × maxLeverage）
 * ```
 *
 * 两条最反直觉的：
 * - **`av` 那道初始保证金地板不是可省略的数值修饰。** 地板 binding 时 `av ∝ size`、`mm ∝ size`，
 *   于是 `(av − mm) / absPosition` 与 size 无关 ⇒ 强平价对 size 免疫。SIGLA-66 里「加仓侧看起来
 *   是对的」正是被这条掩盖的假绿。
 * - **tier 自洽循环**：解出的 liq 要让 `liq × absPosition` 落回它所用的那一档，否则换档重试；
 *   全档都不自洽 → 无解（`null`）。单 tier 下退化为「算一次、落不进就 null」。
 *
 * @see ADR-0101 预估强平价镜像官方前端求解器
 */
export function solveLiquidationPrice(args: {
  /** 锚点价：恒为 markPx（限价挂被动侧时由 caller 顶替为限价）。 */
  readonly markPrice: Numeric;
  /** **下单后净持仓**的方向，不是本单方向。 */
  readonly side: "long" | "short";
  /** 求解器口径账户净值：cross = 可用抵押 + 现有仓 mm 加回；isolated = 净仓 mark 值 + 现金腿。 */
  readonly liveAccountValue: Numeric;
  /** 净持仓名义价值。 */
  readonly totalNotional: Numeric;
  /** 净持仓绝对值；0 → `null`（净仓不存在，UI 印 N/A）。 */
  readonly absPosition: Numeric;
  /** 用户选定杠杆（初始保证金地板用）。 */
  readonly leverage: number;
  /** 升序 tier 列表；单 tier 传 `[{ lowerBound: 0, maxLeverage }]`。 */
  readonly tiers: ReadonlyArray<MarginTier>;
}): BigNumber | null {
  const absPosition = safeBN(args.absPosition).abs();
  if (absPosition.isLessThanOrEqualTo(0)) return null;

  const markPrice = safeBN(args.markPrice);
  const totalNotional = safeBN(args.totalNotional);
  const sideSign = args.side === "long" ? new BigNumber(1) : new BigNumber(-1);

  // av = max(liveAccountValue, totalNtlPos / min(leverage, tier.maxLeverage))
  const { tier: notionalTier } = resolveMarginTier({ notional: totalNotional, tiers: args.tiers });
  const floorLeverage = Math.min(args.leverage, notionalTier.maxLeverage);
  const imFloor = floorLeverage > 0 ? totalNotional.dividedBy(floorLeverage) : new BigNumber(0);
  const accountValue = BigNumber.maximum(safeBN(args.liveAccountValue), imFloor);

  for (let i = 0; i < args.tiers.length; i += 1) {
    const tier = args.tiers[i];
    if (tier === undefined) continue;
    const denom = new BigNumber(1).minus(
      sideSign.multipliedBy(calcMaintenanceMarginRate(tier.maxLeverage)),
    );
    if (denom.isZero()) continue;
    const mm = calcMaintenanceMarginAtTier({
      notional: totalNotional,
      tiers: args.tiers,
      tierIndex: i,
    });
    const liq = markPrice.minus(
      sideSign.multipliedBy(accountValue.minus(mm)).dividedBy(absPosition).dividedBy(denom),
    );
    if (liq.isLessThanOrEqualTo(0) || liq.isGreaterThan(SOLVER_PRICE_CEILING)) continue;

    // tier 自洽：解出的强平价对应的名义价值必须落回本档区间。
    const solvedNotional = liq.multipliedBy(absPosition);
    const upperBound = args.tiers[i + 1]?.lowerBound;
    const inTier =
      solvedNotional.isGreaterThanOrEqualTo(tier.lowerBound) &&
      (upperBound === undefined || solvedNotional.isLessThan(upperBound));
    if (inTier) return liq;
  }
  return null;
}

export function calcLiquidationPrice(args: {
  readonly side: "long" | "short";
  /** 公式中的「price」：通常是 entry price 或当前 mark price。 */
  readonly entryPrice: Numeric;
  /** 必须 > 0。 */
  readonly absSize: Numeric;
  /** cross: accountValue - mmRequired；isolated: isolatedMargin - mmRequired。可为负。 */
  readonly marginAvailable: Numeric;
  /** 0..1 小数；通常由 `MMRCalculator.calcMaintenanceMarginRate(maxLeverage)` 提供。 */
  readonly maintenanceMarginRate: Numeric;
}): BigNumber {
  const size = safeBN(args.absSize).abs();
  if (size.isLessThanOrEqualTo(0)) return new BigNumber(0);
  const price = safeBN(args.entryPrice);
  const ma = safeBN(args.marginAvailable);
  const mmr = safeBN(args.maintenanceMarginRate);
  const sideSign = args.side === "long" ? new BigNumber(1) : new BigNumber(-1);

  // 1 - mmr × side
  const denom = new BigNumber(1).minus(mmr.multipliedBy(sideSign));
  if (denom.isZero()) return new BigNumber(0);

  // liq = price - side × (ma / size) / denom
  const term = sideSign.multipliedBy(ma.dividedBy(size)).dividedBy(denom);
  return price.minus(term);
}

/**
 * 强平距离 = |markPx − liquidationPx| ÷ markPx（0..1 小数比率，SIGLA-1649 条件 `liquidation_distance` 口径）。
 *
 * `liquidationPx` 取 HL `clearinghouseState` 权威值（`null` = 当前不会被强平，如保证金充足的逐仓/低杠杆仓），
 * 此时距离无意义 → `undefined`；`markPx ≤ 0` 同理不可算。
 */
export function calcLiquidationDistance(args: {
  readonly markPx: Numeric;
  readonly liquidationPx: Numeric | null | undefined;
}): BigNumber | undefined {
  if (args.liquidationPx === null || args.liquidationPx === undefined) return undefined;
  const mark = safeBN(args.markPx);
  if (!mark.isGreaterThan(0)) return undefined;
  return mark.minus(safeBN(args.liquidationPx)).abs().dividedBy(mark);
}
