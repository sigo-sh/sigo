// EVM ⇄ Core 划转结果 → 一句说明 + 严重度（SIGLA-1068 / ADR-0238）。表单内联（没发出的原因）与
// 「sheet 关掉后才有结论」的 toast 共用同一出处；文案逐字同 web `CoreEvmTransferDialog` / `CoreEvmTransferFlowStatus`。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { CoreEvmTransferResult, CoreEvmTransferSubmitFailure } from "@sigla/funds";

import { hyperEvmGateBlockedText } from "../../../funding/hyperEvmGateBlockedText";

export interface CoreEvmTransferResultMessage {
  readonly message: string;
  readonly severity: "success" | "warning" | "error";
}

/** 没发出（拒签 / HL 拒绝 / 重复提交）或提交本身抛错：什么都没发出，核余额后重试。 */
export function coreEvmTransferFailedText(i18n: I18n): string {
  return i18n._(msg`Transfer failed. Nothing was sent — review balances and retry.`);
}

/** 确定没发出的原因：闸挡下给具体原因，其余给安全重试提示。 */
export function coreEvmTransferSubmitFailureText(
  i18n: I18n,
  failure: CoreEvmTransferSubmitFailure,
): string {
  if (failure.reason !== "gateBlocked") return coreEvmTransferFailedText(i18n);
  if (failure.block === "linkedTransferReverts") {
    return i18n._(
      msg`The token contract on HyperEVM would reject this transfer right now. Nothing was sent.`,
    );
  }
  return hyperEvmGateBlockedText(i18n, failure.block);
}

/** `ended`（Flow 没给结论就结束：用户结束跟踪）无需告知，返回 `null`。 */
export function coreEvmTransferResultMessage(
  i18n: I18n,
  result: CoreEvmTransferResult,
): CoreEvmTransferResultMessage | null {
  switch (result.status) {
    case "arrived":
      return { message: i18n._(msg`Transfer succeeded`), severity: "success" };
    case "unverified":
      return {
        message: i18n._(
          msg`Transfer may have failed on HyperEVM. Check your HyperEVM balance before transferring again.`,
        ),
        severity: "warning",
      };
    case "ended":
      return null;
    case "failed":
      return result.reason === "evmReverted"
        ? { message: i18n._(msg`Transfer failed on HyperEVM`), severity: "error" }
        : { message: coreEvmTransferSubmitFailureText(i18n, result), severity: "error" };
  }
}
