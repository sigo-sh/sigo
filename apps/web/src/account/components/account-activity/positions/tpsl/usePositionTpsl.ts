/**
 * usePositionTpsl —— 持仓 TP/SL 提交的 web 壳绑定（ADR-0049 issue 03）。
 *
 * 编排（先撤后建 + mutation）已下沉内核 `useSubmitPositionTpsl`；本 hook 只把结构化
 * `PositionTpslSubmitOutcome` 映射成英文 sonner toast（经 `runWithWriteFeedback` 两段式）。mobile 侧另有等价映射走中文。
 */
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import type { TradingWriteAction } from "@sigla/account";
import type { PositionTpslBlocker, PositionTpslSubmitOutcome } from "@sigla/perps";
import type { SubmitToastResolution } from "@sigla/uikit/ui/submit-toast";

import { runWithWriteFeedback } from "../../writeFeedback";

const BLOCKER_MESSAGES: Record<PositionTpslBlocker, MessageDescriptor> = {
  flatPosition: msg`No position available to set TP/SL`,
  missingLeg: msg`Enable at least one TP or SL`,
  missingFixedSize: msg`Enter a fixed size`,
  invalidFixedSize: msg`Invalid fixed size`,
  fixedSizeExceedsPosition: msg`Fixed size cannot exceed current position`,
  missingTriggerPrice: msg`Enter a trigger price`,
  invalidTriggerPrice: msg`Invalid trigger price`,
  missingLimitPrice: msg`Limit TP/SL requires a limit price`,
  invalidLimitPrice: msg`Invalid limit price`,
  immediateTriggerRisk: msg`Mark price has already crossed the trigger; the order would trigger immediately`,
};

function blockerMessage(blocker: PositionTpslBlocker | undefined, i18n: I18n): string {
  return i18n._(blocker ? BLOCKER_MESSAGES[blocker] : msg`TP/SL parameters are incomplete`);
}

/**
 * 结构化 outcome → 落地 toast。blocked / rejected 走 error（文案不变），unknown 走 warning，ok 逐字对齐官方
 * `TP/SL order placed, waiting to trigger.`（整仓替换同一条，SIGLA-1071）。
 */
function resolvePositionTpslToast(
  outcome: PositionTpslSubmitOutcome,
  i18n: I18n,
): SubmitToastResolution {
  if (outcome.kind === "blocked") {
    return { tone: "error", message: blockerMessage(outcome.blocker, i18n) };
  }
  if (outcome.kind === "rejected") {
    return {
      tone: "error",
      message: outcome.canceledExisting
        ? i18n._(
            msg({
              message: `Old TP/SL canceled, but setting new TP/SL failed: ${ph({ detail: outcome.detail })}`,
            }),
          )
        : i18n._(msg({ message: `Failed to set TP/SL: ${ph({ detail: outcome.detail })}` })),
    };
  }
  if (outcome.kind === "unknown") {
    // 结果不明：新 TP/SL 可能已挂上，只引导核实，不劝重发。
    return {
      tone: "warning",
      message: outcome.canceledExisting
        ? i18n._(
            msg`Old TP/SL canceled, but the new TP/SL couldn't be confirmed. Check your open orders before trying again.`,
          )
        : i18n._(
            msg`The TP/SL order couldn't be confirmed. Check your open orders before trying again.`,
          ),
    };
  }
  return { tone: "success", message: i18n._(msg`TP/SL order placed, waiting to trigger.`) };
}

export function usePositionTpslFeedback() {
  const { i18n } = useLingui();
  /** 两段式：`Order submitted`（loading）→ 同一 toast 原位落地；门挡下不出 toast（见 `writeFeedback`）。 */
  const submitPositionTpsl = (
    action: Pick<
      TradingWriteAction<PositionTpslSubmitOutcome, unknown>,
      "disabled" | "reason" | "run"
    >,
  ) =>
    runWithWriteFeedback(action, {
      loading: i18n._(msg`Order submitted`),
      success: (outcome) => resolvePositionTpslToast(outcome, i18n),
      error: () => i18n._(msg`The TP/SL order couldn't be submitted. Please try again.`),
    });
  return { submitPositionTpsl };
}
