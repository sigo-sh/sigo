import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { unconfirmedWriteText } from "@sigla/account/shell";
import type {
  DepositAmountIssue,
  FundingErrorKind,
  FundingErrorReading,
  FundingRoute,
  WithdrawAmountIssue,
  WithdrawProgress,
} from "@sigla/funds";
import { readFundingError } from "@sigla/funds/shell";
import { isAmbiguousUserSignedWrite } from "@sigla/shared-kernel";

import { describeSigningPolicyRejection } from "../../platform/auth/signingPolicyRejection";

/**
 * 网络卡 / sheet 选项 / 摘要 Network 行 / 说明文案共用的链名：按 `route.network` 出真实链
 * （mainnet `Arbitrum` / testnet `Arbitrum Sepolia`），与 web `fundingRouteNetworkLabel` 同规则（SIGLA-919）。
 * testnet 地址只在 Arbitrum Sepolia 收款，写「Arbitrum」会被误读成主网。链名是专有名词，不进 catalog。
 */
export function fundingRouteLabel(i18n: I18n, route: FundingRoute): string {
  if (route.labelKey === "hyperevm") return i18n._(msg`HyperEVM`);
  const chain = route.network === "mainnet" ? "Arbitrum" : "Arbitrum Sepolia";
  return route.labelKey === "arbitrum"
    ? chain
    : i18n._(msg({ message: `${ph({ chain })} (Legacy Bridge)` }));
}

export function fundingFeeErrorText(i18n: I18n): string {
  return i18n._(msg`The funding fee could not be loaded. Please try again.`);
}

// 资金写失败 → 稳定、可行动、已本地化的摘要（SIGLA-501）。分类器与 5 条源串逐字复用 web
// （contexts/funds 的 `readFundingError` + apps/web/src/pages/funding/FundingWalletError.tsx），
// 两壳同一套 Published Language。此前 Mobile 直印 `error.message`——那是把 provider 自由文本
// （可能含 Authorization / signature / 完整 request body）原样送进 UI，已由本函数 + 安全投影取代。
// web 的 `canceledDepositMessage` 分叉只对外部钱包 deposit 成立，Mobile 走 embedded 直签，故不分叉。
const fundingErrorMessages: Record<FundingErrorKind, MessageDescriptor> = {
  userRejected: msg`Request rejected in your wallet`,
  chainSwitchFailed: msg`Network switch failed`,
  gasFeeChanged: msg`Network fees changed before submission. Submit the deposit again to refresh the gas estimate.`,
  insufficientGasFunds: msg`Add a small amount of ETH to your wallet to pay the Arbitrum network fee.`,
  // 兜底：HL 拒绝包的原文为空时才用（正常路径透出 `FundingErrorReading.exchangeMessage`）。
  exchangeRejected: msg`The funding request could not be completed.`,
  rateLimited: msg`Hyperliquid is busy. Try again in a moment.`,
  unknown: msg`The funding request could not be completed.`,
};

/** `reading` 是 funds 对同一个 `error` 的安全读法（`/shell` 的 `readFundingError(error)`，渲染期与回调里同一个调用）。 */
export function fundingWriteErrorSummary(
  i18n: I18n,
  error: unknown,
  reading: FundingErrorReading,
): string {
  // 超时 / 断线 = 结果未确认，不得讲成普通失败（SIGLA-1398 包 A）。
  if (isAmbiguousUserSignedWrite(error)) return unconfirmedWriteText(i18n);
  const policyRejection = describeSigningPolicyRejection(i18n, error);
  if (policyRejection !== null) return policyRejection;
  const { kind } = reading;
  if (kind === "exchangeRejected") {
    return reading.exchangeMessage ?? i18n._(fundingErrorMessages[kind]);
  }
  return i18n._(fundingErrorMessages[kind]);
}

/** 错误区组件用：渲染期的资金写失败 → 本地化稳定摘要（同 {@link fundingWriteErrorSummary}）。 */
export function useFundingWriteErrorSummary(error: unknown): string {
  const { i18n } = useLingui();
  return fundingWriteErrorSummary(i18n, error, readFundingError(error));
}

/** 写回调里用（`onError` 当场 toast，不能调 hook）：同 {@link useFundingWriteErrorSummary}。 */
export function fundingWriteErrorText(i18n: I18n, error: unknown): string {
  return fundingWriteErrorSummary(i18n, error, readFundingError(error));
}

// 提现进度文案：一签 / 两签由 `@sigla/funds` 的真实执行计划决定（分离账户缺口补足才有第一腿），
// 壳只如实印出来——不在这里按「有没有 spot 余额」自己猜会签几次。
export function withdrawProgressText(i18n: I18n, progress: WithdrawProgress): string {
  if (progress.phase === "transfer") {
    return i18n._(msg`Transferring balance… (step 1 of 2)`);
  }
  return progress.total === 2
    ? i18n._(msg`Confirming withdrawal… (step 2 of 2)`)
    : i18n._(msg`Confirming withdrawal…`);
}

// 报错归字段、CTA 归动作：金额非法的那句话住金额卡内（紧贴出错的输入框），CTA 只宣告动作。
// 空输入不是错误——用户还没填，没有可指出的问题。`nan` 是「费用未就绪算不出最低额」那一档，
// 它自己的解释由费用错误行承担，金额框不重复报警。两个方向共用同一张表形态与同一个取值函数，
// 只差表本身（issue 字面量两套不通用，故表分两张、逻辑一份）。
type IssueMessages<Issue extends string> = Partial<
  Record<Issue, (minimumUsdc: string, asset: string) => MessageDescriptor>
>;

function amountIssueText<Issue extends string>(
  i18n: I18n,
  messages: IssueMessages<Issue>,
  issue: Issue | null,
  minimumUsdc: string,
  asset: string,
): string | null {
  const descriptor = issue === null ? undefined : messages[issue]?.(minimumUsdc, asset);
  return descriptor === undefined ? null : i18n._(descriptor);
}

const depositIssueMessages: IssueMessages<DepositAmountIssue> = {
  "below-min": (minUsdc, asset) =>
    msg({ message: `Minimum deposit: ${ph({ minUsdc })} ${ph({ asset })}` }),
  "exceeds-balance": () => msg`Insufficient wallet balance`,
};

const withdrawIssueMessages: IssueMessages<WithdrawAmountIssue> = {
  "below-fee": (minimum, asset) =>
    msg({ message: `Minimum withdrawal: ${ph({ minimum })} ${ph({ asset })}` }),
  "exceeds-max": () => msg`Insufficient balance`,
};

export function depositAmountIssueText(
  i18n: I18n,
  issue: DepositAmountIssue | null,
  minUsdc: string,
  asset: string,
): string | null {
  return amountIssueText(i18n, depositIssueMessages, issue, minUsdc, asset);
}

export function withdrawAmountIssueText(
  i18n: I18n,
  issue: WithdrawAmountIssue | null,
  minimumUsdc: string,
  asset: string,
): string | null {
  return amountIssueText(i18n, withdrawIssueMessages, issue, minimumUsdc, asset);
}

/** 金额输入的合法形状：纯十进制、至多一个小数点（故负号 / 字母 / 第二个点一律拒绝，保留上一版）。 */
const EDITABLE_DECIMAL_PATTERN = /^\d*(?:\.\d*)?$/;

export function retainValidFundingAmountInput(nextValue: string, previousValue: string): string {
  return EDITABLE_DECIMAL_PATTERN.test(nextValue) ? nextValue : previousValue;
}
