import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { PositionTpslBlocker, PositionTpslSubmitOutcome } from "@sigla/perps";
import { formatReject } from "@sigla/trading-kernel/headless";

import { notify } from "../../../../platform/feedback/feedback";
import { hapticError, hapticImpact, hapticSuccess } from "../../../../platform/haptics/haptics";

export function useMobilePositionTpslFeedback() {
  const { i18n } = useLingui();
  const blockerText: Partial<Record<PositionTpslBlocker, string>> = {
    flatPosition: i18n._(msg`No position is available for TP/SL`),
    missingLeg: i18n._(msg`Enable at least one take-profit or stop-loss leg`),
    missingTriggerPrice: i18n._(msg`Enter a trigger price`),
    invalidTriggerPrice: i18n._(msg`Enter a valid trigger price`),
    immediateTriggerRisk: i18n._(
      msg`The mark price has crossed the trigger, so this order would execute immediately`,
    ),
    missingFixedSize: i18n._(msg`Enter a close size`),
    invalidFixedSize: i18n._(msg`Enter a valid close size`),
    fixedSizeExceedsPosition: i18n._(msg`Close size exceeds the position size`),
    missingLimitPrice: i18n._(msg`Enter a limit price`),
    invalidLimitPrice: i18n._(msg`Enter a valid limit price`),
  };

  const resolve = (outcome: PositionTpslSubmitOutcome): boolean => {
    if (outcome.kind === "blocked") {
      notify(
        (outcome.blocker && blockerText[outcome.blocker]) ??
          i18n._(msg`TP/SL settings are incomplete`),
        "error",
      );
      hapticError();
      return false;
    }
    if (outcome.kind === "rejected") {
      const detail = formatReject(outcome.detail, i18n);
      notify(
        outcome.canceledExisting
          ? i18n._(
              msg({
                message: `Existing TP/SL orders were cancelled, but the new settings failed: ${ph({ detail })}`,
              }),
            )
          : i18n._(msg({ message: `Couldn't set TP/SL: ${ph({ detail })}` })),
        "error",
      );
      hapticError();
      return false;
    }
    if (outcome.kind === "unknown") {
      // 结果不明：新 TP/SL 可能已挂上，只引导核实，不劝重发。
      notify(
        outcome.canceledExisting
          ? i18n._(
              msg`Existing TP/SL orders were cancelled, but the new settings couldn't be confirmed. Check your open orders before trying again.`,
            )
          : i18n._(
              msg`Couldn't confirm the TP/SL order. Check your open orders before trying again.`,
            ),
        "warning",
      );
      hapticImpact();
      return false;
    }
    notify(
      outcome.canceledExisting
        ? i18n._(msg`Position TP/SL replaced`)
        : i18n._(msg`Position TP/SL submitted`),
      "success",
    );
    hapticSuccess();
    return true;
  };
  return {
    resolve,
    reject: () => {
      notify(i18n._(msg`The TP/SL order couldn't be submitted. Please try again.`), "error");
      hapticError();
    },
  };
}
