import type BigNumber from "bignumber.js";

import { computeTwapSchedule, type TwapSchedule } from "@sigla/trading-kernel";

import type { OrderConfirmationFeeRates } from "../../../domain/calculators/orderConfirmationSummary";
import {
  computeScaleLadder,
  resolveScaleReferencePrice,
  type ScaleLadder,
} from "../../../domain/calculators/scaleLadder";
import type { OrderDraftAssessment, PerpsSidePresentation } from "./assessOrderDraft";
import type { OrderFooterEstimate, SideEstimate } from "./estimateOrderFooter";

/** 缓存属于单个运行时；依赖列表由拥有计算规则的编排处明确声明。 */
function createCalculation<T>(capacity = 1) {
  const entries: Array<{ readonly inputs: ReadonlyArray<unknown>; readonly value: T }> = [];
  return (inputs: ReadonlyArray<unknown>, calculate: () => T): T => {
    const index = entries.findIndex(
      (entry) =>
        inputs.length === entry.inputs.length &&
        inputs.every((value, i) => Object.is(value, entry.inputs[i])),
    );
    if (index >= 0) {
      const cached = entries[index];
      if (cached) return cached.value;
    }
    const value = calculate();
    entries.push({ inputs, value });
    if (entries.length > capacity) entries.shift();
    return value;
  };
}

export function createTicketCalculations() {
  // 两侧数量可以不同；有界保留双方及 footer 等价单用到的最近中间结果。
  const scale = createCalculation<ScaleLadder>(4);
  const twap = createCalculation<TwapSchedule>();
  // 买卖两侧阶梯参考价各一份；与总量无关，故键里没有 size。
  const scaleReferenceCache = createCalculation<BigNumber | null>(2);
  const scaleReference: typeof resolveScaleReferencePrice = (input, market) =>
    scaleReferenceCache(
      [market, input.side, input.startPrice, input.endPrice, input.totalOrders, input.sizeSkew],
      () => resolveScaleReferencePrice(input, market),
    );
  const scaleLadder: typeof computeScaleLadder = (input, market) =>
    scale(
      [
        market,
        input.startPrice,
        input.endPrice,
        input.totalOrders,
        input.sizeSkew,
        input.totalSize,
      ],
      () => computeScaleLadder(input, market),
    );
  const twapSchedule: typeof computeTwapSchedule = (fields, sizing = {}) =>
    twap([fields.days, fields.hours, fields.minutes, sizing.size, sizing.price], () =>
      computeTwapSchedule(fields, sizing),
    );
  return {
    scaleLadder,
    scaleReference,
    twapSchedule,
    size: createCalculation<string>(),
    slippageSize: createCalculation<string>(),
    feeRates: createCalculation<OrderConfirmationFeeRates | undefined>(),
    sizeRatio: createCalculation<number>(),
    buySlippage: createCalculation<BigNumber | null>(),
    sellSlippage: createCalculation<BigNumber | null>(),
    buyMax: createCalculation<BigNumber>(),
    sellMax: createCalculation<BigNumber>(),
    buy: createCalculation<OrderDraftAssessment>(),
    sell: createCalculation<OrderDraftAssessment>(),
    buyPresentation: createCalculation<PerpsSidePresentation>(),
    sellPresentation: createCalculation<PerpsSidePresentation>(),
    footer: createCalculation<OrderFooterEstimate | null>(),
    footerSides: {
      scaleLadder,
      scaleReference,
      buy: createCalculation<SideEstimate>(),
      sell: createCalculation<SideEstimate>(),
    },
  };
}
