/**
 * MMRCalculator — HL 维持保证金率 / 维持保证金计算（纯函数；带 tier 一等支持）。
 *
 * HL 协议公式（gitbook /trading/margin-tiers）：
 *   maintenance_margin_rate(tier_n) = (1 / max_leverage_at_tier_n) / 2
 *   maintenance_margin = notional × mmr_rate - maintenance_deduction
 *   maintenance_deduction(0) = 0
 *   maintenance_deduction(n) = maintenance_deduction(n-1) +
 *                              lower_bound(n) × (mmr_rate(n) - mmr_rate(n-1))
 *
 * 单 tier 退化为 `tiers = [{ lowerBound: 0, maxLeverage }]`，公式一致：
 *   mm = notional × (1/(2L)) - 0 = notional × MMR
 *
 * 设计要点：
 * - tier 列表要求升序；resolveMarginTier 返回 notional 落在的 tier 索引
 * - maintenanceMargin 永远 ≥ 0（数学上 deduction 设计就保证 mm 单调）
 * - marginRatio：mm = 0 守卫返回 0（仓位空 / 无 mm 需求）
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

export interface MarginTier {
  /** notional position value 下限（USDC）；首 tier 通常为 0。 */
  readonly lowerBound: BigNumber;
  readonly maxLeverage: number;
}

/** HL `meta.marginTables[i][1].marginTiers[j]` 一项（线格式，lowerBound 是字符串）。 */
export interface HlMarginTierWire {
  readonly lowerBound: string | number;
  readonly maxLeverage: number;
}

/** HL `meta.marginTables`：`[id, table]` 元组列表。 */
export type HlMarginTables = ReadonlyArray<
  readonly [number, { readonly marginTiers: ReadonlyArray<HlMarginTierWire> }]
>;

/**
 * 由 `meta.universe[i].marginTableId` + `meta.marginTables` 解析该 coin 的 tier 列表。
 *
 * 官方前端 `buildTiers` 反混淆伪码（ADR-0101 / SIGLA-98）：
 * ```
 * table = marginTableId <= 50 ? { marginTiers: [{ lowerBound: 0, maxLeverage: marginTableId }] }
 *                             : meta.marginTables[marginTableId - 50]?.[1]
 * ```
 * 两条别漏：**`≤ 50` 时 id 本身就是 maxLeverage**（退化单档，不查表）、**查表要减 50 偏移**。
 * 这里按 id 匹配元组而非按下标取（`marginTables` 现在恰好从 50 起连续，两法等价；
 * 按 id 匹配对将来表列表不连续也成立）。
 *
 * 表缺失 / 空档 → `undefined`（caller 决定过渡态，一般退回 `[{lowerBound:0, maxLeverage}]`）。
 * upperBound 与 maintenanceDeduction **不存字段**：前者 = 下一档 lowerBound、后者由
 * {@link calcMaintenanceDeduction} 按升序列表递推，存下来只会多一份可漂移的真相。
 */
export function buildMarginTiers(args: {
  readonly marginTableId: number;
  readonly marginTables: HlMarginTables;
}): ReadonlyArray<MarginTier> | undefined {
  if (args.marginTableId <= 50) {
    return [{ lowerBound: new BigNumber(0), maxLeverage: args.marginTableId }];
  }
  const entry = args.marginTables.find(([id]) => id === args.marginTableId);
  const wireTiers = entry?.[1]?.marginTiers;
  if (wireTiers === undefined || wireTiers.length === 0) return undefined;
  return wireTiers.map((t) => ({
    lowerBound: safeBN(t.lowerBound),
    maxLeverage: t.maxLeverage,
  }));
}

/** HL 标准公式：MMR = 1 / (2 × max_leverage)。leverage ≤ 0 → 0。 */
export function calcMaintenanceMarginRate(maxLeverage: number): BigNumber {
  if (maxLeverage <= 0) return new BigNumber(0);
  return new BigNumber(1).dividedBy(new BigNumber(2).multipliedBy(maxLeverage));
}

/**
 * 按 notional 找落在哪一 tier。
 * `tiers` 必须按 `lowerBound` 升序；空数组抛错（domain invariant）。
 */
export function resolveMarginTier(args: {
  readonly notional: Numeric;
  readonly tiers: ReadonlyArray<MarginTier>;
}): { readonly index: number; readonly tier: MarginTier } {
  const tiers = args.tiers;
  if (tiers.length === 0) {
    throw new Error("resolveMarginTier: tiers must be non-empty");
  }
  const n = safeBN(args.notional);
  let chosen = 0;
  for (let i = 0; i < tiers.length; i += 1) {
    const t = tiers[i];
    if (t === undefined) continue;
    if (n.isGreaterThanOrEqualTo(t.lowerBound)) {
      chosen = i;
    } else {
      break;
    }
  }
  const tier = tiers[chosen];
  if (tier === undefined) {
    throw new Error("resolveMarginTier: unexpected undefined tier");
  }
  return { index: chosen, tier };
}

/** 计算 tier_n 的 maintenance_deduction（递推）。 */
export function calcMaintenanceDeduction(args: {
  readonly tierIndex: number;
  readonly tiers: ReadonlyArray<MarginTier>;
}): BigNumber {
  if (args.tierIndex <= 0) return new BigNumber(0);
  let deduction = new BigNumber(0);
  let prevRate = calcMaintenanceMarginRate(args.tiers[0]?.maxLeverage ?? 0);
  for (let i = 1; i <= args.tierIndex; i += 1) {
    const tier = args.tiers[i];
    if (tier === undefined) break;
    const rate = calcMaintenanceMarginRate(tier.maxLeverage);
    deduction = deduction.plus(tier.lowerBound.multipliedBy(rate.minus(prevRate)));
    prevRate = rate;
  }
  return deduction;
}

/**
 * 维持保证金（含 tier deduction）：
 *   mm = notional × mmr_rate(tier) - maintenance_deduction(tier)
 *
 * 单 tier asset 直接传 `[{ lowerBound: 0, maxLeverage }]`；deduction 自然为 0。
 */
export function calcMaintenanceMargin(args: {
  readonly notional: Numeric;
  readonly tiers: ReadonlyArray<MarginTier>;
}): BigNumber {
  const notional = safeBN(args.notional);
  const { index, tier } = resolveMarginTier({ notional, tiers: args.tiers });
  const rate = calcMaintenanceMarginRate(tier.maxLeverage);
  const deduction = calcMaintenanceDeduction({ tierIndex: index, tiers: args.tiers });
  const mm = notional.multipliedBy(rate).minus(deduction);
  return mm.isNegative() ? new BigNumber(0) : mm;
}

/**
 * 指定 tier 上的维持保证金（**不按 notional 重新选档、不裁负**）：
 *   mm(tier_n, notional) = notional × mmr_rate(tier_n) - maintenance_deduction(n)
 *
 * 与 {@link calcMaintenanceMargin} 的区别：后者按 notional 自己选档并裁负，用于「这笔仓现在要多少 mm」；
 * 本函数用于强平价求解器**遍历 tier 试解**时按当前试探档算 mm——此时 notional 尚未落进该档是常态，
 * 负值是求解过程的中间量（落不进区间的解会被求解器自己丢弃），裁负反而会掩盖不自洽的解。
 * 镜像官方前端 `Yt(tier, ntl) = ntl / (2 × tier.maxLeverage) - tier.maintenanceDeduction`。
 */
export function calcMaintenanceMarginAtTier(args: {
  readonly notional: Numeric;
  readonly tiers: ReadonlyArray<MarginTier>;
  readonly tierIndex: number;
}): BigNumber {
  const tier = args.tiers[args.tierIndex];
  if (tier === undefined) {
    throw new Error("calcMaintenanceMarginAtTier: tierIndex out of range");
  }
  const rate = calcMaintenanceMarginRate(tier.maxLeverage);
  const deduction = calcMaintenanceDeduction({ tierIndex: args.tierIndex, tiers: args.tiers });
  return safeBN(args.notional).multipliedBy(rate).minus(deduction);
}

/**
 * marginRatio = accountValue ÷ maintenanceMargin。
 * mm ≤ 0 时返回 0（无 mm 需求场景；caller 自行解释为「∞」）。
 */
export function calcMarginRatio(args: {
  readonly accountValue: Numeric;
  readonly maintenanceMargin: Numeric;
}): BigNumber {
  const mm = safeBN(args.maintenanceMargin);
  if (mm.isLessThanOrEqualTo(0)) return new BigNumber(0);
  return safeBN(args.accountValue).dividedBy(mm);
}
