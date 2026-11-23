import type BigNumber from "bignumber.js";

import {
  calcFundingPayment,
  calcLiquidationPrice,
  calcMaintenanceMarginAtTier,
  calcMaintenanceMarginRate,
  type MarginTier,
} from "@sigla/perps/server";
import { safeBN } from "@sigla/shared-kernel/server";

import type { Direction } from "../signal/dsl";
import type { MarginTierSpec } from "../value-objects/marketData";
import type { LedgerBar } from "./ledgerBar";
import type { OpenPosition } from "./records";

// 资金费与强平（spec §3，SIGLA-1874；账本层 BigNumber）。资金费付款、维持保证金、分档与强平价公式经 `@sigla/perps/server`
// 复用 App 的同一份实现，这里只做回测特有的部分：强平价怎么按分档求、触到之后怎么结算。
//
// - 资金费：HL 每小时结算一次，每次是 8 小时费率的 1/8；归档存的 `fundingHistory` 费率就是这每小时的那一份。
//   付款 = 仓位数量 × oracle 价 × 费率，费率为正多头付空头、为负空头付多头。
//   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding
//   归档没有 oracle 价，用结算那根 K 线的开盘价代替（偏差见 spec §3「资金费与强平的实现细则」）。
// - 强平：只用本仓逐仓保证金与未实现盈亏判断，不动用账户剩余现金；
//   维持保证金 = 名义价值 × 该档维持保证金率 − 该档扣减额，维持保证金率 = 该档最高杠杆下初始保证金的一半。
//   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations
//   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margin-tiers
//   HL 按 mark 价判断；回测用 K 线最高 / 最低价代替。结算按 backstop 强平处理（保守）：仓位按强平价转走、不收手续费，
//   本仓剩余保证金不退，账户其余现金保留。

/** MarketSpec 的分档 → perps 的分档（下限转 BigNumber）。 */
export function ledgerMarginTiers(tiers: readonly MarginTierSpec[]): readonly MarginTier[] {
  return tiers.map((tier) => ({
    lowerBound: safeBN(tier.lowerBound),
    maxLeverage: tier.maxLeverage,
  }));
}

export interface FundingInput {
  readonly direction: Direction;
  readonly size: BigNumber;
  /** 结算价（oracle 价的代替：结算那根 K 线的开盘价）。 */
  readonly price: BigNumber;
  /** 本小时费率（8h 费率的 1/8，HL `fundingHistory` 原样）。 */
  readonly rate: BigNumber;
}

/** 一次整点资金费对这个仓位的净收付：正 = 收到，负 = 付出（perps 的付款公式是用户视角「正 = 应付」，取反）。 */
export function fundingPayment({ direction, size, price, rate }: FundingInput): BigNumber {
  return calcFundingPayment({
    signedSize: direction === "long" ? size : size.negated(),
    oraclePrice: price,
    fundingRate: rate,
  }).negated();
}

/**
 * 新仓与旧快照共用：开仓名义 ÷ 杠杆 − 开仓手续费 + 本仓累计资金费，不含未实现盈亏。
 * 加仓（SIG-205）：开仓价是按量加权的持仓均价、手续费累加，所以「均价 × 数量 ÷ 杠杆」= 各笔「成交价 × 数量 ÷ 杠杆」之和，同 HL
 * 加仓时按新增那笔的初始保证金划入本仓。减仓：数量、开仓手续费、资金费按剩余比例缩小，另扣留在本仓里的那份平仓费
 * （`partialCloseFees`），即剩余保证金 =（1 − 减仓比例）×（减仓前保证金 − 平仓费），同 HL testnet 实测。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining
 */
export function isolatedPositionMargin(position: OpenPosition, leverage: BigNumber): BigNumber {
  const margin = position.entryPrice
    .times(position.size)
    .div(leverage)
    .minus(position.entryHlFee)
    .minus(position.entryBuilderFee)
    .plus(position.funding);
  return position.partialCloseFees === undefined ? margin : margin.minus(position.partialCloseFees);
}

/**
 * 本仓之外的可用保证金（SIG-205 加仓的购买力基数）：现金（含锁在逐仓里的保证金）− 本仓逐仓保证金；空仓即全部现金。逐仓的浮盈
 * 只留在本仓当保证金，不能拿来开新仓（margining 文档）。回测账本与实盘规划共用。
 */
export function freeMarginOutside(
  cash: BigNumber,
  position: OpenPosition | null,
  leverage: BigNumber,
): BigNumber {
  return position === null ? cash : cash.minus(isolatedPositionMargin(position, leverage));
}

/**
 * 减仓后剩余仓位的 `partialCloseFees`（SIG-205）：HL 先从本仓逐仓保证金扣平仓费、再按剩余比例释放，所以这次的平仓费连同之前
 * 留下的那份，按「剩余数量 ÷ 减仓前数量」留在本仓里扣（testnet 实测，docs/spikes/strategy-add-reduce/FINDINGS.md）。
 */
export function partialCloseFeesAfterReduce(
  previous: BigNumber | undefined,
  closeFee: BigNumber,
  remaining: BigNumber,
  sizeBefore: BigNumber,
): BigNumber {
  const kept = previous === undefined ? closeFee : previous.plus(closeFee);
  return kept.times(remaining).div(sizeBefore);
}

/** 初始保证金不足就跳过；手续费在本仓保证金内扣，不额外占用可用现金。 */
export function isolatedEntrySkipReason(
  notional: BigNumber,
  leverage: BigNumber,
  availableCash: BigNumber,
): "insufficient_margin" | null {
  return notional.div(leverage).gt(availableCash) ? "insufficient_margin" : null;
}

export interface LiquidationInput {
  readonly direction: Direction;
  readonly size: BigNumber;
  readonly entryPrice: BigNumber;
  /** 本仓按开仓价计的逐仓保证金（不含未实现盈亏）。 */
  readonly isolatedMargin: BigNumber;
  /** 按下限升序。 */
  readonly tiers: readonly MarginTier[];
}

/**
 * 强平价：本仓逐仓保证金 + 未实现盈亏 = 维持保证金的那个价。HL 公式
 * `liq_price = price − side × margin_available / position_size / (1 − l × side)`，其中 `price` 取开仓价、
 * `margin_available = 逐仓保证金 − 按开仓价计的维持保证金`、`l` = 该档维持保证金率。
 *
 * 分档：维持保证金率看「强平价对应的名义价值」落在哪一档（liquidations 文档原话）。档内维持保证金对价格是线性的，
 * 所以逐档试解，解出的名义价值落回本档才算数。多头保证金够厚、跌到 0 也不爆 → `null`。
 *
 * 不用 perps 的 `solveLiquidationPrice`：它镜像 HL 前端的**下单前预估**，把账户净值托底到「名义价值 ÷ 杠杆」（初始保证金
 * 下限，ADR-0101），已结资金费等造成的保证金减少会被它抬高，强平价算得偏远。回测要的是按实际逐仓保证金结算的那个价。
 */
export function liquidationPrice({
  direction,
  size,
  entryPrice,
  isolatedMargin,
  tiers,
}: LiquidationInput): BigNumber | null {
  for (const [index, tier] of tiers.entries()) {
    const maintenanceAtEntry = calcMaintenanceMarginAtTier({
      notional: size.times(entryPrice),
      tiers,
      tierIndex: index,
    });
    const price = calcLiquidationPrice({
      side: direction,
      entryPrice,
      absSize: size,
      marginAvailable: isolatedMargin.minus(maintenanceAtEntry),
      maintenanceMarginRate: calcMaintenanceMarginRate(tier.maxLeverage),
    });
    if (price.lte(0)) continue;
    const notional = price.times(size);
    const upper = tiers[index + 1]?.lowerBound;
    if (notional.gte(tier.lowerBound) && (upper === undefined || notional.lt(upper))) return price;
  }
  return null;
}

/**
 * 这根 K 线是否触到强平价；触到返回结算参考价：强平价，或开盘就已越过时的开盘价（跳空，结果更差）。
 */
export function liquidationReference(
  direction: Direction,
  level: BigNumber,
  bar: LedgerBar,
): BigNumber | null {
  if (direction === "long") {
    if (bar.low.gt(level)) return null;
    return bar.open.lt(level) ? bar.open : level;
  }
  if (bar.high.lt(level)) return null;
  return bar.open.gt(level) ? bar.open : level;
}
