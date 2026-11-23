// 票据**数量框**的键入期闸（SIGLA-807 续）——与价格侧 `priceTickQuantizer` 对偶，共用
// `numericInputGate` 底座，只在「什么算合法」上分叉。
//
// 数量规则比价格简单：**纯小数位上限，不受 5 位有效数字约束**
// （内核 `acceptsHlSizeInput`，SIGLA-1140）。所以不存在价格那边
// 「整数位换小数位」的纠缠，长度上限就是整数位 + 小数点 + 精度位数。
//
// 数量框的单位键有 base coin / quote(USDC) / Margin 三档（现货两档），三档都过闸，
// 精度源按档位切换：base 档是**协议规则** `szDecimals`；quote / Margin 档打的是金额，
// 精度源是 `QUOTE_DISPLAY_DECIMALS`（固定 2 位）——⚠️ 这是 Sigla 仿 HL 官方前端 UI 行为的
// **一致性选择，不是协议规则**：HL 协议没有对应的 quote-size 精度约束（`szDecimals` 只管
// base token），quote 输入最终按 price 换算回 base size 才受 `szDecimals` 约束，见
// [Tick and lot size](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)。
// perps 另有百分比态（SIGLA-805，框里印 `35%`），闸不罩它（`useSizeInputGate` 的
// `enabled` 由调用方按百分比态另行关闭）。
import { acceptsHlSizeInput, QUOTE_DISPLAY_DECIMALS } from "@sigla/shared-kernel";

import { maxLengthForAppend } from "./input-gate/numericInputGate";

/** 数量闸只需要「这个键入串能不能留在框里」一件事——perps 与 spot 的 market 各自满足。 */
export interface LotValidator {
  acceptsSizeInput(raw: string): boolean;
}

/**
 * 输入期数量闸（JS 兜底档）：非法键入串不进 draft。判据全归内核 `acceptsHlSizeInput`
 * （经 market 的 `acceptsSizeInput` 到达，SIGLA-1140）：`szDecimals=0` 拒小数点、
 * 小数段长度含尾随零 ≤ `szDecimals`，壳侧不再自带镜像规则。
 */
export function acceptsSizeInput(value: string, market: LotValidator): boolean {
  return market.acceptsSizeInput(value);
}

/**
 * 键入期闸的 native 同步档：判据与底座一致，见 `maxLengthForAppend`。
 * 数量侧的具体后果：ETH `szDecimals=4`，`2300.0005` 已占满 4 位小数 ⇒ 长度钉死；
 * 整数部分随便长（`23000005` 是 0 位小数的合法 lot），故整数档不设限。
 */
export function sizeInputMaxLength(value: string, market: LotValidator): number | undefined {
  return maxLengthForAppend(value, (candidate) => acceptsSizeInput(candidate, market));
}

/**
 * quote(USDC) / Margin 档的 `LotValidator`——精度源固定 `QUOTE_DISPLAY_DECIMALS`，
 * 不依赖具体市场。两个数量框调用点（perps / spot）按当前档位在 `market` 与本常量间切换。
 */
export const quoteLotValidator: LotValidator = {
  acceptsSizeInput: (raw) => acceptsHlSizeInput(raw, QUOTE_DISPLAY_DECIMALS),
};
