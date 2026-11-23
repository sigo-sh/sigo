/**
 * MarginService — 保证金编排（application 层 deep service）。
 *
 * 把"按 margin mode 派生可用保证金 + 串联 IM→MMR→tier→liquidation→PnL"
 * 这层原本散落在各 caller 的组装知识收进单一入口。domain/calculators 只保留纯公式；
 * 本服务负责编排，UI 任何 margin / liq / PnL 估算必须调本服务（见 CONTEXT.md
 * 「保证金编排服务（MarginService）」）。
 *
 * HL 公式引证（gitbook /trading/margin-tiers）：
 *   maintenance_margin_rate = 1 / (2 × max_leverage)
 *
 * ⚠️ **预估强平价不照 gitbook 写**——gitbook 那条裸公式没定义 `price` 是 entry 还是 mark、
 * 也没定义「已有持仓 + 新单」怎么合并，照它写不出可对账的实现。判官是官方前端估算器实现
 * （反混淆伪码见 `solveLiquidationPrice` + `estimateForOrder` 注释，ADR-0101）。
 *
 * 边界：
 * - `estimateForOrder` 算的是**下单后净持仓**（不是「一笔新仓」），净仓为 0 → liq = `null`。
 * - `viewForPosition` 的 liq **直接采信 HL 权威 `position.liquidationPrice`**，不重算。
 * - `totalNtlPos` 取盘口 walk 的 clearing price（SIGLA-97）；**无盘口时强平价为 null**。
 * - tiers 恒取 `market.marginTiers`（HL `meta.marginTables` 解析的真实分档，SIGLA-98），
 *   caller 传 `tiers` 才覆盖；meta 未带分档时由 PerpMarket 退化单档。
 * - ⚠️ 上面两条**耦合**：clearingPx 抬高名义价值会换档，进而改变求解器里
 *   `max(liveAccountValue, ntl / min(leverage, tier.maxLeverage))` 那道地板。改任一条都要两条一起对账
 *   （现场对拍数据见 ADR-0101 与 `marginTiers.integration.test.ts`）。
 */
import BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";
import { isUnifiedBalanceMode } from "@sigla/account/server";
import { safeBN, safeBNNullable, type Numeric } from "@sigla/shared-kernel/server";
import {
  DEFAULT_MAX_SLIPPAGE_BPS,
  effectiveMarketSlippageRate,
} from "@sigla/trading-kernel/server";

import { walkClearingPrice, type BookWalkLevel } from "../../domain/calculators/BookWalkCalculator";
import { calcInitialMargin } from "../../domain/calculators/IMCalculator";
import {
  calcLiquidationPrice,
  solveLiquidationPrice,
} from "../../domain/calculators/LiquidationCalculator";
import {
  calcMaintenanceMargin,
  calcMaintenanceMarginAtTier,
  calcMaintenanceMarginRate,
  calcMarginRatio,
  resolveMarginTier,
  type MarginTier,
} from "../../domain/calculators/MMRCalculator";
import { calcReturnOnEquity, calcUnrealizedPnL } from "../../domain/calculators/PnLCalculator";
import type { AccountSummary } from "../../domain/entities/AccountSummary";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { MarginMode, Position } from "../../domain/entities/Position";

type Side = "long" | "short";

const ZERO = new BigNumber(0);
const ONE = new BigNumber(1);
const MINUS_ONE = new BigNumber(-1);
/** 官方 walk 边界对卖侧滑点的上限：70%（`Math.min(a, .7)`）。 */

/**
 * Cross 求解器口径账户净值 = 可用抵押 + **现有仓维持保证金加回**。
 *
 * 加回不是修饰：`crossMaintenanceMarginUsed` 是账户级、已经含了本 coin 现有仓那一份，
 * 求解器随后又会对净仓减一次 mm——不加回就扣两遍（ADR-0101 决策 4）。
 */
function crossLiveAccountValue(args: {
  readonly markPrice: BigNumber;
  readonly existingSigned: BigNumber;
  readonly tiers: ReadonlyArray<MarginTier>;
  readonly account?: AccountSummary;
  readonly accountMode?: AccountAbstractionMode;
}): BigNumber {
  const { account } = args;
  const isUnified = args.accountMode !== undefined && isUnifiedBalanceMode(args.accountMode);
  const maintenanceUsed = account?.maintenanceMarginUsed ?? ZERO;

  // unified / portfolio margin：抵押在 spot，取 HL 服务端算好的 tokenToAvailableAfterMaintenance；
  // 响应未带该字段的老数据回退 spotUsdcTotal − mm（口径近似，有借贷时不等，见 ADR-0101）。
  const collateral = isUnified
    ? (account?.availableAfterMaintenance ??
      safeBN(account?.spotUsdcTotal ?? account?.equity).minus(maintenanceUsed))
    : safeBN(account?.crossAccountValue ?? account?.equity).minus(maintenanceUsed);

  const existingNotional = args.existingSigned.abs().multipliedBy(args.markPrice);
  const { index } = resolveMarginTier({ notional: existingNotional, tiers: args.tiers });
  const existingMaintenance = calcMaintenanceMarginAtTier({
    notional: existingNotional,
    tiers: args.tiers,
    tierIndex: index,
  });
  return collateral.plus(existingMaintenance);
}

/**
 * Isolated 求解器口径账户净值 = `净仓 × anchor + 现金腿`，现金腿从 HL `rawUsd` 出发推演。
 *
 * 反向腿**按比例释放且释放额含未实现盈亏**（`(rawUsd + anchor × szi)` 就是逐仓净值），
 * 同向腿加本单 IM——两条都镜像官方（ADR-0101 决策 5）。净仓归零时现金腿清零。
 */
function isolatedLiveAccountValue(args: {
  readonly anchorPrice: BigNumber;
  readonly leverage: number;
  readonly existingSigned: BigNumber;
  readonly signedOrderSize: BigNumber;
  readonly netSignedSize: BigNumber;
  /** 现有逐仓仓位的现金腿；无持仓时为 0（新仓没有现金腿）。 */
  readonly rawUsd: BigNumber;
}): BigNumber {
  const { anchorPrice } = args;
  let cash = args.rawUsd;
  let remainingOrder = args.signedOrderSize;
  let remainingPosition = args.existingSigned;

  const isOpposite = (): boolean =>
    !remainingPosition.isZero() &&
    remainingOrder.isGreaterThan(0) !== remainingPosition.isGreaterThan(0);

  if (isOpposite()) {
    const overlap = BigNumber.minimum(remainingOrder.abs(), remainingPosition.abs());
    const signedOverlap = remainingOrder.isNegative() ? overlap.negated() : overlap;
    // 释放比例 = 重叠量 / |szi|；释放基数是逐仓净值（含未实现盈亏），不是锁定保证金。
    cash = cash.minus(
      cash
        .plus(anchorPrice.multipliedBy(remainingPosition))
        .multipliedBy(overlap.dividedBy(remainingPosition.abs())),
    );
    remainingOrder = remainingOrder.minus(signedOverlap);
    remainingPosition = remainingPosition.plus(signedOverlap);
    cash = cash.minus(anchorPrice.multipliedBy(signedOverlap));
  }

  if (!isOpposite()) {
    if (args.leverage > 0) {
      cash = cash.plus(anchorPrice.multipliedBy(remainingOrder).abs().dividedBy(args.leverage));
    }
    remainingPosition = remainingPosition.plus(remainingOrder);
    cash = cash.minus(anchorPrice.multipliedBy(remainingOrder));
  }

  if (remainingPosition.isZero()) cash = ZERO;
  return args.netSignedSize.multipliedBy(anchorPrice).plus(cash);
}

/**
 * walk 的价格边界：限价单 = 用户限价；市价单 = mid × (1 ± maxSlippage) 按 HL 价格规则规整。
 *
 * 卖侧滑点按共享 policy 夹到 70%，规整走「协议量化」门（buy → floor / sell → ceil）——
 * 与普通市价提交路径（`computeMarketLimitPrice`）保持同一口径，否则容量预估与真实挂单价
 * 会在卖侧差一个 tick（ADR-0134 决策 1）。
 */
function resolveWalkBound(args: {
  readonly market: PerpMarket;
  readonly isBuy: boolean;
  readonly limitPrice: BigNumber | null;
  readonly midPrice: BigNumber;
  readonly maxSlippageBps: number;
}): BigNumber | null {
  if (args.limitPrice !== null) return args.limitPrice;
  if (args.midPrice.isNaN() || args.midPrice.lte(0)) return null;

  const rate = effectiveMarketSlippageRate(args.isBuy ? "buy" : "sell", args.maxSlippageBps);
  const factor = args.isBuy ? ONE.plus(rate) : ONE.minus(rate);
  return safeBN(
    args.market.roundToValidTick(args.midPrice.multipliedBy(factor), args.isBuy ? "buy" : "sell"),
  );
}

export interface OrderMarginEstimateInput {
  readonly market: PerpMarket;
  /** liquidation 语义方向；下单 buy/sell 由 caller 映射（开仓 buy→long、sell→short）。 */
  readonly side: Side;
  /** 下单数量（base coin）；内部取绝对值。 */
  readonly size: Numeric;
  /** 成交参考价（limit / 保护价 / mark）：Cost / notional / 净仓名义价值口径。 */
  readonly price: Numeric;
  readonly leverage: number;
  readonly marginMode: MarginMode;
  /** cross 模式提供账户摘要；缺省时抵押按 0 计算。 */
  readonly account?: AccountSummary;
  /** HL 账户抽象模式；unified/portfolio margin 的 Cross 抵押取 spot 侧口径。 */
  readonly accountMode?: AccountAbstractionMode;
  /** 覆盖用 margin tiers（升序）；**缺省取 `market.marginTiers`**（HL meta 解析的真实分档）。 */
  readonly tiers?: ReadonlyArray<MarginTier>;
  /**
   * **该 coin 上的现有持仓**——预估强平价的主语是「下单后净持仓」，没有它就只能当全新仓算（SIGLA-66）。
   * 缺省 = 无持仓。caller 负责按 `market.coin` 取对。
   */
  readonly position?: Position;
  /** reduce-only：官方把有效 size 钳到 `min(|szi|, sz)`，同向下单直接归零。 */
  readonly reduceOnly?: boolean;
  /** 强平价锚点价（HL `markPx`）；缺省回退 `price`。**不是 entry、不是加权均价**。 */
  readonly markPrice?: Numeric;
  /** 用户限价（无则 null）：挂在**被动侧**时顶替 mark 当锚点，其余情况不参与。 */
  readonly limitPrice?: Numeric | null;
  /**
   * 盘口快照（SIGLA-97）：`totalNtlPos` 取 walk 出的 clearing price，不是成交参考价。
   * **缺盘口 ⇒ 强平价算不出（null）**——官方同样在无 book 时整条返回 null，不拿参考价顶替。
   */
  readonly book?: OrderBookSnapshot;
  /** mid（市价单 walk 边界 = mid × (1 ± maxSlippage) 的基准）；限价单不参与。 */
  readonly midPrice?: Numeric;
  /**
   * 市价单最大滑点（bps）；缺省 = HL 默认 8%。
   * 官方只在**下单区市价单**传用户设置，条件单一律走默认值（ADR-0101 / SIGLA-67 三桶）。
   */
  readonly maxSlippageBps?: number;
}

/** 走 walk 需要的盘口两侧（对齐 `L2BookSnapshot`，只取 walk 用得上的字段）。 */
export interface OrderBookSnapshot {
  readonly bids: ReadonlyArray<BookWalkLevel>;
  readonly asks: ReadonlyArray<BookWalkLevel>;
}

export interface OrderMarginEstimate {
  /** 本单名义价值 = |size| × price。 */
  readonly notional: BigNumber;
  /** 本单 gross 初始保证金；用于 Margin basis 输入换算，不表达已有持仓变化。 */
  readonly initialMargin: BigNumber;
  /** 下单后净持仓 IM − 下单前持仓 IM；负数表示释放保证金。 */
  readonly initialMarginDelta: BigNumber;
  readonly maintenanceMarginRate: BigNumber;
  /** 本单名义价值对应的维持保证金。 */
  readonly maintenanceMargin: BigNumber;
  /** 下单后净持仓（带符号）：`position.signedSize + sideSign × 有效 size`。 */
  readonly netSignedSize: BigNumber;
  /** 求解器口径的账户净值（cross / isolated 推法不同）；诊断用。 */
  readonly liveAccountValue: BigNumber;
  /** 下单后净持仓的预估强平价；**净仓为 0 或无解 → null**（UI 印 `N/A`，不是 0、不是 `--`）。 */
  readonly liquidationPrice: BigNumber | null;
}

export interface PositionMarginViewInput {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly account: AccountSummary;
  /** 当前 mark price，用于 notional / PnL 口径。 */
  readonly markPrice: Numeric;
  readonly tiers?: ReadonlyArray<MarginTier>;
}

export interface PositionMarginView {
  readonly notional: BigNumber;
  readonly initialMargin: BigNumber;
  readonly maintenanceMargin: BigNumber;
  readonly marginRatio: BigNumber;
  readonly unrealizedPnL: BigNumber;
  readonly returnOnEquity: BigNumber;
  /** HL 权威 `liquidationPx`；HL 未就绪时为 null（不臆造）。 */
  readonly liquidationPrice: BigNumber | null;
}

export interface MaxReducibleMarginInput {
  readonly position: Position;
  readonly market: PerpMarket;
  /** 当前 mark price，用于 notional → maintenanceMargin 口径。 */
  readonly markPrice: Numeric;
  readonly tiers?: ReadonlyArray<MarginTier>;
}

export interface IsolatedMarginAdjustInput {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly markPrice: Numeric;
  /** 有符号保证金变动（加为正、减为负），USDC。 */
  readonly deltaMargin: Numeric;
  readonly tiers?: ReadonlyArray<MarginTier>;
}

export interface IsolatedMarginAdjustPreview {
  /** 调整后锁定保证金 = marginUsed + Δ（钳 ≥ 0）。 */
  readonly newMargin: BigNumber;
  /** 调整后强平价：锚定 HL 权威 `liquidationPx` + 公式位移量；HL liq 为 null 时回退纯公式绝对值。 */
  readonly newLiquidationPrice: BigNumber;
}

export const MarginService = {
  /**
   * 下单前估算：本单 gross IM、净仓 IM 变化、mm + **下单后净持仓**的预估强平价。
   *
   * ⚠️ 主语是净持仓不是「这一笔单」——同一个 coin 上只有一个仓位，减仓 / 加仓 / 反向翻转都只是
   * 净仓的三种变化方式。逐条镜像官方前端估算函数（ADR-0101），反混淆伪码：
   *
   * ```
   * szi          = 现有持仓（带符号，无仓=0）
   * effSize      = reduceOnly ? (szi × sideSign >= 0 ? 0 : min(|szi|, sz)) : sz
   * net          = szi + sideSign × effSize
   * anchor       = markPx；若 limitPx 挂在被动侧（(limitPx > markPx) !== isBuy）则顶替为 limitPx
   * totalNtlPos  = clearingPx × |net|                        // 我们暂用成交参考价，SIGLA-97 换盘口 walk
   * cross:    liveAccountValue = 抵押 + mm(现有仓 @ markPx)   // mm 是账户级已扣过的，必须加回
   *           抵押 = unified ? tokenToAvailableAfterMaintenance[USDC]
   *                          : crossMarginSummary.accountValue − crossMaintenanceMarginUsed
   * isolated: 现金腿从 rawUsd 出发按反向/同向腿推演，liveAccountValue = net × anchor + 现金腿
   * liq          = solveLiquidationPrice({ anchor, net 的方向, liveAccountValue, totalNtlPos, |net|, ... })
   * ```
   */
  estimateForOrder(input: OrderMarginEstimateInput): OrderMarginEstimate {
    const { market, side, leverage, marginMode } = input;
    const size = safeBN(input.size).abs();
    const price = safeBN(input.price);
    const notional = size.multipliedBy(price);

    const initialMargin = calcInitialMargin({ absSize: size, price, leverage });
    const maintenanceMarginRate = calcMaintenanceMarginRate(market.maxLeverage);
    const tiers = input.tiers ?? market.marginTiers;
    const maintenanceMargin = calcMaintenanceMargin({ notional, tiers });

    const sideSign = side === "long" ? ONE : MINUS_ONE;
    const existingSigned = input.position?.signedSize ?? ZERO;
    // reduce-only：同向下单归零（官方口径，此时估算 = 现有仓），反向钳到现有仓量。
    const effectiveSize = input.reduceOnly
      ? existingSigned.multipliedBy(sideSign).isNegative()
        ? BigNumber.minimum(existingSigned.abs(), size)
        : ZERO
      : size;
    const netSignedSize = existingSigned.plus(sideSign.multipliedBy(effectiveSize));
    const absNet = netSignedSize.abs();
    const existingInitialMargin = calcInitialMargin({
      absSize: existingSigned.abs(),
      price,
      leverage,
    });
    const netInitialMargin = calcInitialMargin({ absSize: absNet, price, leverage });
    const initialMarginDelta = netInitialMargin.minus(existingInitialMargin);

    // 锚点恒 markPx（缺 mark 时回退成交参考价）；限价挂被动侧才顶替。
    // ⚠️ 限价 ≤ 0（用户正在输入 / 清空）不是「挂在被动侧」，直接不参与——否则买侧会把锚点顶成 0。
    const markPrice = input.markPrice !== undefined ? safeBN(input.markPrice) : price;
    const limitPriceRaw = input.limitPrice === undefined ? null : safeBNNullable(input.limitPrice);
    const limitPrice =
      limitPriceRaw !== null && limitPriceRaw.isGreaterThan(0) ? limitPriceRaw : null;
    const isBuy = side === "long";
    const anchorPrice =
      limitPrice !== null && limitPrice.isGreaterThan(markPrice) !== isBuy ? limitPrice : markPrice;

    // SIGLA-97：名义价值口径 = 盘口 walk 出来的 clearing price × |净仓|，不是成交参考价。
    // 无盘口（首帧未到 / WS 断线）⇒ 算不出，整条强平价降级为 null（官方同样返回 null）。
    const walkBound = resolveWalkBound({
      market,
      isBuy,
      limitPrice,
      midPrice: input.midPrice !== undefined ? safeBN(input.midPrice) : markPrice,
      maxSlippageBps: input.maxSlippageBps ?? DEFAULT_MAX_SLIPPAGE_BPS,
    });
    const clearingPrice =
      input.book === undefined || walkBound === null
        ? null
        : walkClearingPrice({
            levels: isBuy ? input.book.asks : input.book.bids,
            // 官方 walk 传的是**钳过 reduce-only 的有效量**，不是原始 size。
            size: effectiveSize,
            bound: walkBound,
            isBuy,
          });
    const totalNotional = clearingPrice === null ? null : clearingPrice.multipliedBy(absNet);

    // 逐仓已有仓位但 HL 没给 `rawUsd`：现金腿起点未知 ⇒ 推不出 liveAccountValue。
    // 拿 0 顶替会印出一个看着像真的的错数（ADR-0101 决策 8「客户端推不出来的一律采信 HL」的反面），
    // 所以整条估算降级为「算不出」——UI 印 N/A，不臆造。
    const isolatedCashLegUnknown =
      marginMode === "isolated" &&
      input.position !== undefined &&
      !input.position.isFlat &&
      input.position.isolatedRawUsd === null;

    const liveAccountValue =
      marginMode === "isolated"
        ? isolatedLiveAccountValue({
            anchorPrice,
            leverage,
            existingSigned,
            signedOrderSize: sideSign.multipliedBy(effectiveSize),
            netSignedSize,
            rawUsd: input.position?.isolatedRawUsd ?? ZERO,
          })
        : crossLiveAccountValue({
            markPrice,
            existingSigned,
            tiers,
            ...(input.account ? { account: input.account } : {}),
            ...(input.accountMode ? { accountMode: input.accountMode } : {}),
          });

    const liquidationPrice =
      isolatedCashLegUnknown || totalNotional === null
        ? null
        : solveLiquidationPrice({
            markPrice: anchorPrice,
            side: netSignedSize.isNegative() ? "short" : "long",
            liveAccountValue,
            totalNotional,
            absPosition: absNet,
            leverage,
            tiers,
          });

    return {
      notional,
      initialMargin,
      initialMarginDelta,
      maintenanceMarginRate,
      maintenanceMargin,
      netSignedSize,
      liveAccountValue,
      liquidationPrice,
    };
  },

  /** 已有仓位视图：liq 采信 HL 权威值，其余 view 派生。 */
  viewForPosition(input: PositionMarginViewInput): PositionMarginView {
    const { position, market, account } = input;
    const markPrice = safeBN(input.markPrice);
    const size = position.absSize;
    const notional = position.notionalAt(markPrice);

    const initialMargin = calcInitialMargin({
      absSize: size,
      price: position.entryPrice,
      leverage: position.leverage,
    });
    const tiers = input.tiers ?? market.marginTiers;
    const maintenanceMargin = calcMaintenanceMargin({ notional, tiers });
    const marginRatio = calcMarginRatio({
      // unified equity（spot ↔ perp 统一抵押）；未取 spot 时回退 perp accountValue。
      accountValue: account.equity,
      maintenanceMargin,
    });
    const unrealizedPnL = calcUnrealizedPnL({
      signedSize: position.signedSize,
      entryPrice: position.entryPrice,
      markPrice,
    });
    const returnOnEquity = calcReturnOnEquity({ unrealizedPnL, initialMargin });

    return {
      notional,
      initialMargin,
      maintenanceMargin,
      marginRatio,
      unrealizedPnL,
      returnOnEquity,
      liquidationPrice: position.liquidationPrice,
    };
  },

  /**
   * 逐仓「最多还能减多少保证金」= `marginUsed − max(maintenanceMargin, 10% notional)`（钳 ≥ 0）。
   * HL testnet UI 实测对账（ETH 仓 marginUsed 103.45 / notional 51.14 → available to remove 98.33
   * = 103.45 − 10%×51.14）：减保证金真实地板 = `max(维持保证金, 10% notional)`。高杠杆 coin
   * 10%notional binds（mm = notional/(2×maxLev) < 10%）；低杠杆 coin（mm > 10%）由维持保证金 binds。
   * maintenanceMargin 含 tier 递推（mark notional）；caller 仍以 HL await+toast 兜真实拒绝。
   * @see docs/spikes/hyperliquid-builder/sdk-spike/FINDINGS.md「F6」（spike 广播探测被高 uPnL 误导，以实时 UI 为准）
   */
  maxReducibleMargin(input: MaxReducibleMarginInput): BigNumber {
    const { position, market } = input;
    const notional = position.absSize.multipliedBy(safeBN(input.markPrice));
    const tiers = input.tiers ?? market.marginTiers;
    const maintenanceMargin = calcMaintenanceMargin({ notional, tiers });
    const floor = BigNumber.maximum(maintenanceMargin, notional.dividedBy(10));
    const reducible = position.marginUsed.minus(floor);
    return reducible.isNegative() ? new BigNumber(0) : reducible;
  },

  /**
   * 逐仓加/减保证金的 live 预览（提交前 HL 给不了新 liq → 纯前端算）：
   * - newMargin = marginUsed + Δ（钳 ≥ 0）
   * - newLiquidationPrice：在新旧 margin 各算一次公式 liq 取**位移量**叠到 HL 权威 liq 上
   *   （entry/mm 在差值里抵消，避免 MarginService 单 tier 近似与表格 HL liq 在 Δ=0 对不上）；
   *   HL `liquidationPx` 为 null（极端超额保证金、不可清算仓）时无锚可锚 → 回退纯公式绝对值。
   */
  previewIsolatedMarginAdjustment(input: IsolatedMarginAdjustInput): IsolatedMarginAdjustPreview {
    const { position, market } = input;
    const size = position.absSize;
    const side: Side = position.isShort ? "short" : "long";
    const delta = safeBN(input.deltaMargin);

    const newMarginRaw = position.marginUsed.plus(delta);
    const newMargin = newMarginRaw.isNegative() ? new BigNumber(0) : newMarginRaw;

    const notional = size.multipliedBy(safeBN(input.markPrice));
    const tiers = input.tiers ?? market.marginTiers;
    const maintenanceMargin = calcMaintenanceMargin({ notional, tiers });
    const maintenanceMarginRate = calcMaintenanceMarginRate(market.maxLeverage);

    const liqAt = (margin: BigNumber): BigNumber =>
      calcLiquidationPrice({
        side,
        entryPrice: position.entryPrice,
        absSize: size,
        marginAvailable: margin.minus(maintenanceMargin),
        maintenanceMarginRate,
      });

    const formulaLiqNew = liqAt(newMargin);
    const shift = formulaLiqNew.minus(liqAt(position.marginUsed));
    const newLiquidationPrice =
      position.liquidationPrice !== null ? position.liquidationPrice.plus(shift) : formulaLiqNew;

    return { newMargin, newLiquidationPrice };
  },
};
