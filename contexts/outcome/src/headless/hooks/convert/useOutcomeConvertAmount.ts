/**
 * useOutcomeConvertAmount（headless）—— Convert 抽屉的金额 / 份额输入：持有原始输入串，
 * 按当前可用量与 lot 精度裁决（`assessOutcomeConvertDraft`）。
 *
 * 壳只拿 `amount` 回显、`setAmount` 写入、`verdict` 渲染 issue 文案或把 `verdict.amount`（已按 lot
 * 规整的 wire 串）喂给 Convert 写动作；草稿裁决零件不出 `.` 门（ADR-0107 ticket / draft 面只准收窄）。
 */
import { useState } from "react";
import type BigNumber from "bignumber.js";

import { assessOutcomeConvertDraft } from "../../../domain/calculators/outcomeConvertDraft";

export type { OutcomeConvertIssue } from "../../../domain/calculators/outcomeConvertDraft";

export function useOutcomeConvertAmount(input: {
  readonly available: BigNumber;
  readonly szDecimals: number;
}) {
  const [amount, setAmount] = useState("");
  const verdict = assessOutcomeConvertDraft({
    amount,
    available: input.available,
    szDecimals: input.szDecimals,
  });
  return { amount, setAmount, verdict };
}
