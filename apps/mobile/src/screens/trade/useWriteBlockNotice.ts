/**
 * useWriteBlockNotice —— 交易写入口「门挡下」提示的唯一文案表（ADR-0204 决策 4）。
 *
 * `run()` 没跑起来（`ran:false`）时：门 6 态 / 确认后作废（superseded）/ 写目标上有未决写尝试
 * （`unresolvedAttempt`）→ 提示。下单 / 平仓 / 反手经 `useWriteReceiptPresenter` 的 `presentBlocked`
 * 带呈现时序发布；撤单（自己的 toast 通道）与改单（面内说明行）直接取文案。
 *
 * 不 import `ui`：撤单 / 改单的调用链不该为一张文案表拖进整个组件库。
 */
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type {
  TradingGateKind,
  UnresolvedWriteAttemptControl,
  WriteRunAbortReason,
} from "@sigla/account";
import { abortBlockReason } from "@sigla/account/shell";

import type { FeedbackSeverity } from "../../platform/feedback/feedback";
import { useWrongRoleBlockedMessage } from "./useWrongRoleBlockedMessage";

/** 一条待露面的结果 / 门挡下提示（toast 严重度与结果行配色同读这一个 `severity`）。 */
export interface WriteNotice {
  readonly severity: FeedbackSeverity;
  readonly message: string;
}

/** 门挡下的原因档：门 6 态 + 确认后作废 + 目标上有未决写尝试。 */
export type WriteBlockKind = TradingGateKind | "superseded" | "unresolvedAttempt";

interface BlockCopy {
  readonly severity: FeedbackSeverity;
  /** `wrongRole` = 读账户角色定文案（多签另一句，见 `useWrongRoleBlockedMessage`）。 */
  readonly message: MessageDescriptor | "wrongRole";
}

/**
 * 门挡下原因 → 提示。🔒 穷尽 `Record`：新增门 kind / 挡下原因时 tsc 先炸，不会静默无声。
 * null = 无声——`run()` 已自己打开门 UI（`NotReady` 登录 sheet、`NeedsEnableTrading`
 * 说明窗，见 `TradingWriteIntentProvider`），或这一档根本到不了点击（`Ready`）。
 */
const BLOCK_COPY: Readonly<Record<WriteBlockKind, BlockCopy | null>> = {
  Resolving: { severity: "info", message: msg`Checking trading readiness. Please wait.` },
  WrongRole: { severity: "error", message: "wrongRole" },
  NotReady: null,
  NeedsEnableTrading: null,
  Ready: null,
  superseded: {
    severity: "error",
    message: msg`Order not submitted: market or account changed. Please review and confirm again.`,
  },
  unresolvedAttempt: {
    severity: "warning",
    message: msg`Your previous order result is unknown. Check your open orders and history before trying again.`,
  },
};

function blockKindOf<TReason>(
  reason: WriteRunAbortReason<TReason> | undefined,
  unresolved: UnresolvedWriteAttemptControl | undefined,
): WriteBlockKind | null {
  if (reason?.kind === "superseded") return "superseded";
  const blocked = abortBlockReason(reason);
  if (blocked?.kind === "gate") return blocked.gate;
  // 动作臂只认未决尝试一档（其余由各入口亮逐格反馈）；锁态读写动作自带的控制，不解析各 context 的 reason 形状。
  if (blocked?.kind === "action" && unresolved?.isUnresolved) return "unresolvedAttempt";
  return null;
}

/**
 * 门挡下原因 → 提示文案（null = 无声）。不带呈现时序：时序归 `useWriteReceiptPresenter`。
 */
export function useWriteBlockNotice(): <TReason>(
  reason: WriteRunAbortReason<TReason> | undefined,
  unresolved?: UnresolvedWriteAttemptControl,
) => (WriteNotice & { readonly kind: WriteBlockKind }) | null {
  const { i18n } = useLingui();
  const wrongRoleMessage = useWrongRoleBlockedMessage();
  return (reason, unresolved) => {
    const kind = blockKindOf(reason, unresolved);
    if (kind === null) return null;
    const copy = BLOCK_COPY[kind];
    if (copy === null) return null;
    return {
      kind,
      severity: copy.severity,
      message: copy.message === "wrongRole" ? wrongRoleMessage : i18n._(copy.message),
    };
  };
}
