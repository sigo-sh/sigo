// 下单票据的**失焦价格量化 + 输入期价格闸**单点（ADR-0136 决策 5 / ADR-0134 决策 1 / ADR-0140 决策 1）。
//
// ± 步进下岗后，失焦规整是这条路径上**唯一**的框内回填量化入口：手打 `3884.23` 失焦即成 `3884.2`，
// 而不是一路显示到确认页才变。走「协议量化」门而不是展示门——回填值会被原样提交回去，
// 用户看到的和签掉的必须是同一个数（提交侧 `OrderSubmitter` / `SpotOrderAssessment` 调的是
// 同一个 `roundToValidTick(value, side)`，同一组参数）。
//
// `TickQuantizer.acceptsPriceInput` 是另一件事：键入期闸，非法键入串当场打不进去，不等失焦才规整。
// 判据本身归内核（`acceptsHlPriceInput`，SIGLA-1119），本文件只把它接到 native 长度档上。
//
// 三个票据价格框（限价 `TicketPriceField` · 触发价与 TP-SL 腿 `OrderNumField`）共用这一份，
// 免得「空值守卫」/「native 长度档」在两处各写一遍还写出不同形状。
import { safeBN, type Numeric } from "@sigla/shared-kernel";

import { maxLengthForAppend } from "./numericInputGate";

/**
 * 票据价格框对 market 的两项需求：失焦 snap tick（`roundToValidTick`）与键入期闸
 * （`acceptsPriceInput`）——perps 与 spot 的 market 各自满足。
 *
 * 方向由调用点按**该字段最终提交时的 side** 显式给出（父单 side / TP-SL 腿的退出方向）：
 * 买单向下取、卖单向上取，规整本身不让用户吃亏（买不比意图贵、卖不比意图便宜）。
 */
export interface TickQuantizer {
  roundToValidTick(value: Numeric, side: "buy" | "sell"): string;
  /**
   * 输入期价格闸（SIGLA-807 / ADR-0140 决策 1）：非法键入串不进 draft。判据归内核单点
   * （`PerpMarket` / `SpotMarket.acceptsPriceInput` → kernel `acceptsHlPriceInput`）：尾随零计入
   * 小数位上限、尾随点仅在还能接非零小数时保留（SIGLA-1119）。壳不再自带一份同形逻辑。
   */
  acceptsPriceInput(raw: string): boolean;
}

/**
 * 键入期闸的 **native 同步档**（SIGLA-807 追加）：判据与底座一致，见 `maxLengthForAppend`。
 * 价格侧的具体后果：`2692.6` 已占满 5 sig figs ⇒ 长度钉死；HL 对整数价不套 5 sig figs，
 * 故 `26925` 仍不设限（`269250` 输得进）。
 */
export function priceInputMaxLength(value: string, market: TickQuantizer): number | undefined {
  return maxLengthForAppend(value, (candidate) => market.acceptsPriceInput(candidate));
}

/**
 * 失焦时该回填什么；**没有可规整的价就返回 `undefined`**（别凭空造一个价出来）。
 *
 * 仅正数进门：`roundToValidTick(>0)` 不抛（见 `scaleLadder` 注释），非正数与空串在这里挡掉。
 */
export function quantizePriceOnBlur(
  value: string,
  market: TickQuantizer,
  side: "buy" | "sell",
): string | undefined {
  const price = safeBN(value);
  if (!price.isFinite() || !price.gt(0)) return undefined;
  return market.roundToValidTick(price, side);
}
