/**
 * useAdjustMarginAction —— 逐仓「加/减保证金」票形写动作（web MarginAdjustDialog / mobile MarginAdjustSheet 共用）。
 *
 * 一张票 = 草稿 + 回显字段 + 成品写动作（ADR-0107 / 0108）：草稿与派生在纯核 `marginAdjustTicket`，
 * 本 hook 只持 React state 并把纯核裁决折进 `TradingWriteAction`。壳读 `fields` 渲染、`dispatch` 编辑、
 * 按钮只看 `action.disabled` / `action.isPending`、点击只调 `action.run()`——金额合法性只有这一个 owner。
 *
 * `run()` 落地 `PerpsMarginAdjustReceipt`（ADR-0311：内核提交并分类，壳只按 code 出文案）。回执
 * `unknown`（可能已生效）后本票锁成 `awaitingConfirmation`：同一 delta 不能再发第二遍（ADR-0204
 * `verify` = 留面锁提交）；保证金变动没有可比的权威目标值，锁随票的生命周期，关面重开即解。
 */
import { useState } from "react";
import type BigNumber from "bignumber.js";

import { useTradingWriteIntent, type WriteActionVerdict } from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/server";

import type { PerpsMarginAdjustReceipt } from "../../application/margin/marginAdjustReceipt";
import {
  assessMarginAdjust,
  INITIAL_MARGIN_ADJUST_DRAFT,
  reduceMarginAdjust,
  type MarginAdjustContext,
  type MarginAdjustDraft,
  type MarginAdjustIntent,
} from "../../application/margin/marginAdjustTicket";
import type { IsolatedMarginAdjustPreview } from "../../application/margin/MarginService";
import type { PositionActionTarget } from "../../application/position/positionActions";
import { useUpdateIsolatedMargin } from "../hooks/position/useUpdateIsolatedMargin";
import type { AccountSettingBlocker, PerpsAccountSettingAction } from "./useAccountSettingActions";

export interface MarginAdjustTicketFields extends MarginAdjustDraft {
  /** 当前 tab 的上限（add=maxAddable / reduce=maxReducible）。 */
  readonly max: BigNumber;
  /** 金额相对 max 的百分比（0~100，供滑块）。 */
  readonly percent: number;
  /** live 预览（新 margin / 新 liq）；mark 缺省或金额为 0 时 undefined。 */
  readonly preview: IsolatedMarginAdjustPreview | undefined;
  /** 金额超过当前 tab 上限——壳给原因，不回写 max。 */
  readonly overMax: boolean;
}

export interface AdjustMarginAction {
  readonly fields: MarginAdjustTicketFields;
  readonly dispatch: (intent: MarginAdjustIntent) => void;
  readonly action: PerpsAccountSettingAction<PerpsMarginAdjustReceipt>;
}

export function useAdjustMarginAction(input: {
  readonly target: PositionActionTarget;
  /** 打开时 mark 快照；缺省时 max=0、预览禁用、不可提交。 */
  readonly markPrice: string | undefined;
  /** 加保证金上限 = account.availableToTrade；缺省按 0。 */
  readonly maxAddable: BigNumber | undefined;
}): AdjustMarginAction {
  const { target, markPrice, maxAddable } = input;
  const intent = useTradingWriteIntent();
  const margin = useUpdateIsolatedMargin();
  const [draft, setDraft] = useState(INITIAL_MARGIN_ADJUST_DRAFT);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);

  const ctx: MarginAdjustContext = {
    position: target.position,
    market: target.market,
    markPrice,
    maxAddable,
  };
  const assessment = assessMarginAdjust(draft, ctx);
  const { deltaUsdc } = assessment;
  const verdict: WriteActionVerdict<PerpsMarginAdjustReceipt, AccountSettingBlocker> =
    // 结果不明的写压过金额裁决：可能已生效，再发就是把同一 delta 打第二遍。
    awaitingConfirmation
      ? { canRun: false, reason: "awaitingConfirmation", attemptable: false }
      : assessment.canSubmit
        ? {
            canRun: true,
            run: () =>
              margin
                .mutateAsync({
                  market: target.market,
                  deltaUsdc,
                  isLong: target.position.isLong,
                })
                .then((receipt) => {
                  if (receipt.status === "unknown") setAwaitingConfirmation(true);
                  return receipt;
                }),
          }
        : { canRun: false, reason: "invalidValue", attemptable: false };

  return {
    fields: {
      ...draft,
      max: assessment.max,
      percent: assessment.percent,
      preview: assessment.preview,
      overMax: assessment.overMax,
    },
    dispatch: (next) => {
      setDraft((current) => reduceMarginAdjust(current, next, ctx));
    },
    action: createTradingWriteAction({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict,
      isPending: margin.isPending,
    }),
  };
}
