/**
 * positionTpslLegView —— 持仓 TP/SL 单腿编辑器的 headless 核（视图模型 + 编辑回填）。
 *
 * 收编原 positionTpslRoeMath 的散函数：leg editor 不再自己组装 TpslConvContext、配对换算
 * 函数、串 clamp→slider-int。改为「喂一条腿的触发价 + 持仓 → 吐可直接渲染的视图
 * 模型」（`buildPositionTpslLegView`）+ 两个编辑回填器（改 amount / ROE → 触发价）。
 * 换算公式仍走 `TpslCalculator`；本模块管「ctx 组装 + slider ROE 钳制 + 符号 + 估算文案」这层
 * 装配——测面归此接口，底层算术另有 TpslCalculator 三重测。
 *
 * ⚠️ 持仓区绑定（单存 triggerPrice、ROE 只读派生、slider 恒 «%»）刻意与下单区
 * `tpslBinding`（双单位 %/$、trigger 与 amount 双存）分离，勿合并。
 *
 * @see ./PositionTpsl（写侧协议坍缩）· ../../domain/calculators/TpslCalculator（底层双向公式）
 */
import BigNumber from "bignumber.js";

import {
  formatInputQuote,
  formatOfficialQuote,
  formatPercent,
  withThousands,
} from "@sigla/shared-kernel";

import {
  amountToTriggerPrice,
  triggerPriceToAmount,
  type TpslConvContext,
} from "../../domain/calculators";
import type { PerpMarket } from "../../domain/entities/PerpMarket";
import type { Position } from "../../domain/entities/Position";
import type { OrderSide, TpslAmountUnit } from "../../domain/value-objects/orderDraftTypes";
import { positionTpslExitSide, wouldTpslTriggerImmediately } from "./PositionTpsl";

/**
 * slider ROE 上限（%）——**仅约束 slider**（有界控件的取值域）。
 * HL 官方持仓 TP/SL 面板无 ROE slider、数字输入与反向换算均不设上限（testnet 实测 2026-08-17：
 * Loss 框可输 300%、显示真值 267.50%，反向回填与 Expected loss 同步跟随），故 ROE 文本框 /
 * 换算一律走真值，勿把此上限套回去（SIGLA-101）。
 */
const MAX_POSITION_TPSL_ROE_PERCENT = 200;

function positionSide(position: Position): OrderSide {
  return position.isLong ? "buy" : "sell";
}

/** «%»(ROE) 换算 ctx——只看 entry/leverage，与数量无关（sizeAsset 仅占位）。 */
function roeContext(kind: "tp" | "sl", position: Position): TpslConvContext {
  return {
    kind,
    side: positionSide(position),
    entry: position.entryPrice,
    leverage: position.leverage,
    sizeAsset: position.absSize,
    unit: "%",
  };
}

/**
 * 带单位 + 应用数量的换算 ctx：
 * - «%»(ROE) 与数量无关；
 * - «$»(USD PnL) = 价格变动 × 应用数量（fixed 模式用 fixedSize，整仓用 absSize）。
 */
function amountContext(
  kind: "tp" | "sl",
  position: Position,
  unit: TpslAmountUnit,
  appliedSize: BigNumber,
): TpslConvContext {
  return {
    kind,
    side: positionSide(position),
    entry: position.entryPrice,
    leverage: position.leverage,
    sizeAsset: appliedSize,
    unit,
  };
}

function nonNegativeRoe(raw: string | number | BigNumber): BigNumber {
  const value = new BigNumber(raw);
  if (!value.isFinite()) return new BigNumber(0);
  return BigNumber.max(0, value);
}

function clampSliderRoe(raw: string | number | BigNumber): BigNumber {
  return BigNumber.min(MAX_POSITION_TPSL_ROE_PERCENT, nonNegativeRoe(raw));
}

/** 触发价 → slider 整数值（无效 / 负 ROE → 0，钳制到 [0, MAX] 取整）。 */
function roeSliderValue(triggerPrice: string, position: Position, kind: "tp" | "sl"): number {
  const roe =
    triggerPrice === ""
      ? new BigNumber(NaN)
      : triggerPriceToAmount(triggerPrice, roeContext(kind, position));
  if (!roe.isFinite() || roe.isNegative()) return 0;
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- slider 档位是无量纲 ROE 整数（返回 number 非展示串），不属 quote 金额门
  return clampSliderRoe(roe).integerValue(BigNumber.ROUND_HALF_UP).toNumber();
}

/** 触发价 → amount 输入显示值（«%» 取整、«$» 取 2 位绝对值）；无效 / 反向 → 留空。 */
function amountInputValue(triggerPrice: string, ctx: TpslConvContext): string {
  if (triggerPrice === "") return "";
  const amount = triggerPriceToAmount(triggerPrice, ctx);
  if (!amount.isFinite()) return "";
  if (ctx.unit === "%") {
    // 反方向触发价 → 负 ROE，留空。
    if (amount.isNegative()) return "";
    return formatPercent(amount, 0);
  }
  // «$» 档是会被提交回去的输入值（amount → 触发价 → wire），方向不能向上（ADR-0132 决策 1）。
  return formatInputQuote(amount.abs());
}

/** 触发价相对 entry 的比较符（文案用）：TP long «≥» / short «≤»；SL long «≤» / short «≥»。 */
function positionTpslComparator(kind: "tp" | "sl", position: Position): "≥" | "≤" {
  const long = position.isLong;
  if (kind === "tp") return long ? "≥" : "≤";
  return long ? "≤" : "≥";
}

export interface PositionTpslEstimate {
  /** mark 触发本腿的比较符（≥ / ≤）。 */
  readonly comparator: "≥" | "≤";
  /** 触发价成交时的**实际**盈亏方向（true=盈利，含持平）——决定符号 / 配色 / 「Est. profit｜loss」标签。 */
  readonly isGain: boolean;
  /** 预期 ROE，带实际盈亏符号，如 "+25.00%"。 */
  readonly roeText: string;
  /** 预期盈亏金额（USDC，已千分位），带实际盈亏符号，如 "+12.35"。 */
  readonly pnlText: string;
}

/**
 * 触发价 → 预期盈亏摘要（文案用）：comparator + ROE% + USD PnL（按应用数量）。
 * 触发价空 / 入参无效（如 «$» 缺数量）→ undefined（UI 退「off」文案）。
 *
 * 符号按**实际** signed PnL 算、不按 kind 硬编码：`triggerPriceToAmount` 吐的是「按 leg 名义方向」
 * 的量（TP 正=盈利、SL 正=亏损，见 kindSign），SL 取反即得真实盈亏。故锁利 SL（entry 之上）显
 * «+»、减亏 TP（entry 之下）显 «−»——砍掉 wrongSideOfEntry 放开这些 HL 合法单后，估算不再说谎。
 */
function positionTpslEstimate(args: {
  readonly kind: "tp" | "sl";
  readonly triggerPrice: string;
  readonly position: Position;
  readonly appliedSize: BigNumber;
}): PositionTpslEstimate | undefined {
  const { kind, triggerPrice, position, appliedSize } = args;
  if (triggerPrice === "") return undefined;
  const rawRoe = triggerPriceToAmount(
    triggerPrice,
    amountContext(kind, position, "%", appliedSize),
  );
  const rawUsd = triggerPriceToAmount(
    triggerPrice,
    amountContext(kind, position, "$", appliedSize),
  );
  if (!rawRoe.isFinite() || !rawUsd.isFinite()) return undefined;
  const realRoe = kind === "tp" ? rawRoe : rawRoe.negated();
  const realUsd = kind === "tp" ? rawUsd : rawUsd.negated();
  const isGain = !realUsd.isNegative();
  const sign = isGain ? "+" : "−";
  return {
    comparator: positionTpslComparator(kind, position),
    isGain,
    roeText: `${sign}${withThousands(formatPercent(realRoe.abs(), 2))}%`,
    pnlText: `${sign}${formatOfficialQuote(realUsd.abs())}`,
  };
}

/**
 * 触发价合法性（唯一「价格无效」态）：触发价已被当前 mark 越过、挂上去会立即成交。
 * HL 仅拦此一种（vs 当前价，不 vs entry）；null = 合法或 mark 缺失无从判定（fail-open）。
 */
export interface PositionTpslLegValidity {
  readonly code: "immediateTrigger";
  /** 合法（不立即成交）要求触发价高于（true）/ 低于（false）当前价——供文案定方向。 */
  readonly needAbove: boolean;
}

/** 持仓 TP/SL 单腿编辑器的完整视图模型（slider + amount 显示 + 估算文案）。 */
export interface PositionTpslLegView {
  /** slider 当前值（ROE 整数，0..sliderMax）。 */
  readonly sliderValue: number;
  /** slider 上限（ROE %）。 */
  readonly sliderMax: number;
  /** amount 框显示值（按 amountUnit：«%» ROE 整数 / «$» 2 位金额）。 */
  readonly amountValue: string;
  /** 触发价预期盈亏摘要；空触发价 / 缺数量 → undefined。 */
  readonly estimate: PositionTpslEstimate | undefined;
  /** 触发价合法性；非 null 时 UI 应以 warning 色提示行取代估算行（提交仍被 blocker 拦，SIGLA-15）。 */
  readonly validity: PositionTpslLegValidity | null;
}

/**
 * 组装一条 TP/SL 腿的视图模型：UI 只需喂当前触发价 + 持仓 + 数量 + 单位，
 * 无需自己搭 ctx / 配对换算 / 串 clamp。slider 恒按 ROE，amount 按单位。
 */
export function buildPositionTpslLegView(args: {
  readonly kind: "tp" | "sl";
  readonly triggerPrice: string;
  readonly position: Position;
  /** 本腿平仓数量（整仓=absSize；Fixed Size 模式=fixedSize），用于 «$» 与估算。 */
  readonly appliedSize: BigNumber;
  readonly amountUnit: TpslAmountUnit;
  /** 当前 mark 价：判定「会否立即成交」；缺省 → fail-open 不判定（validity=null）。 */
  readonly markPrice?: string;
}): PositionTpslLegView {
  const { kind, triggerPrice, position, appliedSize, amountUnit, markPrice } = args;
  const immediate =
    triggerPrice !== "" && wouldTpslTriggerImmediately(position, kind, triggerPrice, markPrice);
  return {
    sliderValue: roeSliderValue(triggerPrice, position, kind),
    sliderMax: MAX_POSITION_TPSL_ROE_PERCENT,
    amountValue: amountInputValue(
      triggerPrice,
      amountContext(kind, position, amountUnit, appliedSize),
    ),
    estimate: positionTpslEstimate({ kind, triggerPrice, position, appliedSize }),
    validity: immediate
      ? { code: "immediateTrigger", needAbove: position.isLong === (kind === "tp") }
      : null,
  };
}

/** «%» ROE 输入矫正：无效 / 负数归零，其余保留真值取整。 */
export function positionTpslCorrectRoeInput(raw: string): string {
  return formatPercent(nonNegativeRoe(raw), 0);
}

/**
 * «%» ROE（slider / amount 框）→ 触发价；无效 / 负数归零，价格 ≤0 / 规整抛 → 留空。
 *
 * 回填值与提交值**必须是同一个数**，故与写路径共用「协议量化」门、同取退出方向
 * （ADR-0134 决策 1；写侧见 {@link ./PositionTpsl} 的 `buildOrder`）。
 */
export function positionTpslTriggerPriceFromRoe(
  roe: string | number,
  kind: "tp" | "sl",
  position: Position,
  market: PerpMarket,
): string {
  const price = amountToTriggerPrice(nonNegativeRoe(roe), roeContext(kind, position));
  if (!price.isFinite() || price.lte(0)) return "";
  try {
    return market.roundToValidTick(price.toFixed(), positionTpslExitSide(position));
  } catch {
    return "";
  }
}

/**
 * «$» amount 框 → 触发价（不钳制，按应用数量换算）；空 / 无效 / ≤0 / 规整抛 → 留空。
 * 门与方向同 {@link positionTpslTriggerPriceFromRoe}。
 */
export function positionTpslTriggerPriceFromAmount(
  amount: string,
  kind: "tp" | "sl",
  position: Position,
  appliedSize: BigNumber,
  market: PerpMarket,
): string {
  if (amount === "") return "";
  const price = amountToTriggerPrice(amount, amountContext(kind, position, "$", appliedSize));
  if (!price.isFinite() || price.lte(0)) return "";
  try {
    return market.roundToValidTick(price.toFixed(), positionTpslExitSide(position));
  } catch {
    return "";
  }
}
