// 全屏下单页（SIGLA-2168）自定义数字键盘的编辑态串变换。
//
// 键盘只写字符串草稿：金额 / 份额 / 派付的金融算术全部由内核 `OutcomeOrderTicketRuntime` 按
// BigNumber 裁决，本模块不参与下单计算（只做「这一键能不能留在框里」与「快捷金额叠加」）。
// 精度门复用协议门 `acceptsHlSizeInput`：金额档 `QUOTE_DISPLAY_DECIMALS`（与票据金额框同一选择），
// 份额档 `szDecimals`（协议 lot）。
import type BigNumber from "bignumber.js";

import {
  acceptsHlSizeInput,
  floorHlSizeToLot,
  formatInputQuote,
  QUOTE_DISPLAY_DECIMALS,
  safeBN,
} from "@sigla/shared-kernel";

export type OutcomeAmountKey =
  "delete" | "." | "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

interface AmountPrecision {
  /** 金额档（quoteToken）/ 份额档（share）。 */
  readonly basis: "value" | "size";
  readonly szDecimals: number;
}

/** 当前档位的编辑态精度上限。 */
export function outcomeAmountMaxDecimals({ basis, szDecimals }: AmountPrecision): number {
  return basis === "value" ? QUOTE_DISPLAY_DECIMALS : szDecimals;
}

/**
 * 键入一键后的下一个编辑串；非法键入（多小数点 / 超精度 / 非数字）返回 `null`，草稿保持不动。
 * `delete` 退格，空串退格仍是空串。
 */
export function appendOutcomeAmountKey(
  current: string,
  key: string,
  precision: AmountPrecision,
): string | null {
  if (key === "delete") return current === "" ? "" : current.slice(0, -1);
  const maxDecimals = outcomeAmountMaxDecimals(precision);
  // 前导 0 归一：`0` 后按数字直接替换、按小数点变成 `0.`，避免 `05` 这类不是金额的编辑串。
  const proposed =
    key === "."
      ? current === ""
        ? "0."
        : `${current}.`
      : current === "0"
        ? key
        : `${current}${key}`;
  if (!/^\d*\.?\d*$/.test(proposed)) return null;
  return acceptsHlSizeInput(proposed, maxDecimals) ? proposed : null;
}

/** 输入态裸串去尾零（`formatInputQuote` 恒 2dp；编辑串保持可继续键入的紧凑形）。 */
function trimInputQuote(value: string): string {
  if (!value.includes(".")) return value;
  return value.replace(/0+$/, "").replace(/\.$/, "");
}

/** 快捷金额（`+$10` 一类）叠加：金额档直接加报价；份额档按限价折份额并 floor 到 lot。 */
export function addOutcomeAmountQuote(
  current: string,
  addQuote: BigNumber,
  options: AmountPrecision & { readonly price?: string | undefined },
): string | null {
  const base = safeBN(current === "" ? "0" : current);
  if (!base.isFinite() || !addQuote.isFinite()) return null;
  if (options.basis === "value") {
    const next = base.plus(addQuote);
    return next.isFinite() ? trimInputQuote(formatInputQuote(next)) : null;
  }
  const price = safeBN(options.price ?? "");
  if (!price.isFinite() || price.lte(0)) return null;
  const next = floorHlSizeToLot(base.plus(addQuote.div(price)), options.szDecimals);
  return next.isFinite() ? next.toFixed() : null;
}

/** Max 档：金额档取可用报价，份额档取可用份额；为 0 时回空串（空金额不可提交）。 */
export function maxOutcomeAmount(
  options: AmountPrecision & {
    readonly maxQuote: BigNumber;
    readonly maxShares: BigNumber;
  },
): string {
  if (options.basis === "value") {
    const max = options.maxQuote;
    return max.isFinite() && max.gt(0) ? trimInputQuote(formatInputQuote(max)) : "";
  }
  const shares = floorHlSizeToLot(options.maxShares, options.szDecimals);
  return shares.isFinite() && shares.gt(0) ? shares.toFixed() : "";
}
