/**
 * Unit 提现金额校验（SIGLA-877）。
 *
 * 在 Core Token Send 的金额校验（非空 / 有限 / >0 / 不超可用额）之上再叠 capability 的
 * vendor 最小额：Unit 提现是签 `spotSend` 给 protocol address 的单向转账，低于最小额的一笔
 * 签出去就收不回来（FINDINGS：BTC 提现最小 0.0003），故在签名前拦下。比较口径是**签名金额**
 * ——先按 token 精度向下量化再比，超精度尾巴不能把金额抬过门槛，`>0` 但量化后为 0 的输入也
 * 一并拦下。最小额缺失 ⇒ fail closed（vendor capability 缺 minimum 本就不会被发布，这里是兜底）。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric, type NumericInput } from "@sigla/shared-kernel";

import {
  validateCoreTokenSendAmount,
  type CoreTokenSendAmountIssue,
  type CoreTokenSendAsset,
} from "../core-token-send/CoreTokenSendAsset";

export type UnitWithdrawAmountIssue =
  CoreTokenSendAmountIssue | "below-minimum" | "minimum-unavailable";

/** 签名前展示 / 上 wire 的金额：向下量化到该 token 精度、无尾随零。调用方须先过校验。 */
export function unitWithdrawSignedAmount(asset: CoreTokenSendAsset, human: NumericInput): string {
  return safeBN(human).decimalPlaces(asset.decimals, BigNumber.ROUND_DOWN).toFixed();
}

export function validateUnitWithdrawAmount(
  asset: CoreTokenSendAsset,
  human: NumericInput,
  maximum: Numeric,
  minimum: Numeric | null,
): UnitWithdrawAmountIssue | null {
  const issue = validateCoreTokenSendAmount(asset, human, maximum);
  if (issue !== null) return issue;
  if (minimum === null) return "minimum-unavailable";
  const signed = safeBN(human).decimalPlaces(asset.decimals, BigNumber.ROUND_DOWN);
  return signed.isLessThan(safeBN(minimum)) ? "below-minimum" : null;
}
