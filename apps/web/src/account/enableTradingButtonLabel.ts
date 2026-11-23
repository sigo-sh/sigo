/**
 * useEnableTrading —— 「开启交易」的 web 薄绑定（account ui）。CONTEXT「Enable Trading」。
 *
 * 编排唯一真源 = `AuthSession.enableTrading()`（@sigla/account，ADR-0055）：按当前
 * `NeedsApproval.missing` 连签（缺 agent→先 agent 后 fee；只缺 fee→只 fee），任一步失败即停。
 * 本 hook 只做快照选择 + 文案派生：steps/step/pending/error 全部读 session 快照，
 * 不在 React 层二次编排（CONTEXT「登录会话」Avoid）。
 *
 * 下单门 CTA 与账户面 popover 复用同一份 context 值（同一 session 实例），
 * 进度天然不漂。
 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { ApprovalStep, EnableTradingStep, WalletOperationPhase } from "@sigla/account";

/** 连签进度里各授权道的短标签（进度条 `i/N <label>` 用）。 */
function approvalStepLabel(step: ApprovalStep, i18n: I18n): string {
  return step === "agent" ? i18n._(msg`Approve Agent`) : i18n._(msg`Approve Builder Fee`);
}

/**
 * 进度文案：计数分母随**本次连签序列** `steps` 自适应——只缺 fee 单签 →「1/1」、
 * 全缺 →「1/2」「2/2」（CONTEXT「这次要签的 1~2 道授权」，禁写死 2/2）。文案 i18n 走
 * `i18n._(msg`…`)`（module-scope，收 i18n 参；ADR-0059）。
 */
export function enableTradingButtonLabel(
  step: EnableTradingStep,
  phase: WalletOperationPhase | null,
  signsSilently: boolean,
  steps: ReadonlyArray<ApprovalStep>,
  i18n: I18n,
): string {
  if (step === "idle") return i18n._(msg`Enable Trading`);
  const index = steps.indexOf(step);
  const position = index >= 0 ? index + 1 : 1;
  const total = steps.length || 1;
  const part = `${position}/${total} ${approvalStepLabel(step, i18n)}`;
  if (phase === "submitting") return i18n._(msg`Submitting… (${part})`);
  if (signsSilently) return i18n._(msg`Enabling trading… (${part})`);
  if (phase === "switchingChain") return i18n._(msg`Switch network in your wallet (${part})`);
  if (phase === "awaitingSignature") return i18n._(msg`Confirm in your wallet (${part})`);
  return i18n._(msg`Enabling trading… (${part})`);
}
