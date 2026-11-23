/**
 * Convert（Split / Merge Outcome）输入草稿裁决——金额 / 份额能不能发出去的唯一判据。
 *
 * 壳只渲染 `issue` 对应文案、把 `amount`（已按 lot 规整的 wire 串）喂给写动作；
 * 非法 / 非正 / 超可用 / 不足一个 lot 的草稿在这里就被挡下，到不了 `splitOutcome` / `mergeOutcome`。
 */
import type BigNumber from "bignumber.js";

import { floorHlSizeToLot, safeBN } from "@sigla/shared-kernel";

export type OutcomeConvertIssue =
  /** 可用量为 0：无余额（Split）/ 无配对份额（Merge），先于输入判定。 */
  | "noAvailable"
  | "empty"
  /** 不是数 / 非正。 */
  | "invalid"
  /** 规整到 lot 后为 0（如 szDecimals=0 时输入 0.4）。 */
  | "belowLot"
  | "exceedsAvailable";

export type OutcomeConvertDraft =
  | { readonly ok: true; readonly amount: string; readonly value: BigNumber }
  | { readonly ok: false; readonly issue: OutcomeConvertIssue };

export function assessOutcomeConvertDraft(input: {
  readonly amount: string;
  readonly available: BigNumber;
  readonly szDecimals: number;
}): OutcomeConvertDraft {
  const { amount, available, szDecimals } = input;
  if (!available.isGreaterThan(0)) return { ok: false, issue: "noAvailable" };
  if (amount.trim() === "") return { ok: false, issue: "empty" };
  const typed = safeBN(amount);
  if (typed.isNaN() || !typed.isGreaterThan(0)) return { ok: false, issue: "invalid" };
  const value = floorHlSizeToLot(typed, szDecimals);
  if (!value.isGreaterThan(0)) return { ok: false, issue: "belowLot" };
  if (value.isGreaterThan(available)) return { ok: false, issue: "exceedsAvailable" };
  return { ok: true, amount: value.toFixed(), value };
}
