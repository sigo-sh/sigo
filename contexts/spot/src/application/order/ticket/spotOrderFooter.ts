/**
 * Spot footer 每格值状态（ADR-0107 Addendum B4）——规则的唯一实现。
 *
 * 现货 footer 是另一张表：无杠杆 ⇒ 无 `Margin Required`、不会清算 ⇒ 无强平价（缺席不是留空，ADR-0117）。
 * 壳只按 `kind` 分支做格式化；「哪几格出现」仍归各壳设计稿（ADR-0117 / ADR-0061 Axis I）。
 */
import type BigNumber from "bignumber.js";

import type { FooterCell, TwapSchedule } from "@sigla/trading-kernel";

import type { SpotScaleLadder } from "../../../domain/calculators/spotScaleLadder";
import {
  estimateSpotSlippageRatio,
  type SpotSlippageBookLevel,
} from "../../../domain/calculators/SpotSlippageCalculator";
import type { SpotOrderAssessment, SpotOrderTypeTab } from "../SpotOrderAssessment";

/** 吃档估算用的原始（不分组）盘口两侧。 */
export interface SpotOrderBookLevels {
  readonly bids: ReadonlyArray<SpotSlippageBookLevel>;
  readonly asks: ReadonlyArray<SpotSlippageBookLevel>;
}

export interface SpotOrderTicketFooter {
  /** 折算后实际下单的 base size（lot 截断后），供「按金额 / ratio」输入时显示「≈ N 币」；无有效 size → null。 */
  readonly effectiveSize: string | null;
  /** 订单名义价值；数量或价格无效时 `unknown`。 */
  readonly orderValue: FooterCell<BigNumber>;
  /** 吃档预估滑点比率（0.0002 = 0.02%）；只对立即执行的市价单适用。 */
  readonly slippage: FooterCell<BigNumber>;
  readonly scaleLadder: SpotScaleLadder | null;
  readonly twapSchedule: TwapSchedule | null;
}

const UNKNOWN = { kind: "unknown" } as const;
const NOT_APPLICABLE = { kind: "notApplicable" } as const;

function slippage(input: {
  readonly side: "buy" | "sell";
  readonly orderType: SpotOrderTypeTab;
  readonly effectiveSize: string | null;
  readonly book: SpotOrderBookLevels | undefined;
  readonly mid: string | undefined;
}): FooterCell<BigNumber> {
  if (input.orderType !== "market") return NOT_APPLICABLE;
  const { book, mid, effectiveSize } = input;
  if (book === undefined || mid === undefined || effectiveSize === null) return UNKNOWN;
  const ratio = estimateSpotSlippageRatio({
    levels: input.side === "buy" ? book.asks : book.bids,
    size: effectiveSize,
    mid,
  });
  // null = 无量 / mid 非正 / 一档都吃不到；吃穿可见深度时 calculator 已线性外推。
  return ratio === null ? UNKNOWN : { kind: "value", value: ratio };
}

export function resolveSpotOrderFooter(input: {
  readonly side: "buy" | "sell";
  readonly orderType: SpotOrderTypeTab;
  readonly assessment: SpotOrderAssessment;
  readonly book: SpotOrderBookLevels | undefined;
  readonly mid: string | undefined;
}): SpotOrderTicketFooter {
  const { assessment } = input;
  return {
    effectiveSize: assessment.effectiveSize,
    orderValue:
      assessment.orderValue === null ? UNKNOWN : { kind: "value", value: assessment.orderValue },
    slippage: slippage({ ...input, effectiveSize: assessment.effectiveSize }),
    scaleLadder: assessment.scaleLadder,
    twapSchedule: assessment.twapSchedule,
  };
}
