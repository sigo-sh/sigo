import type { MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import { unconfirmedWriteText } from "@sigla/account/shell";
import type { FundingErrorKind } from "@sigla/funds";
import { readFundingError } from "@sigla/funds/shell";
import { isAmbiguousUserSignedWrite, safeBN, withThousands } from "@sigla/shared-kernel";

import { PresentationErrorMessage } from "@/platform/shell/PresentationErrorMessage";

const fundingErrorMessages: Record<FundingErrorKind, MessageDescriptor> = {
  userRejected: msg`Request rejected in your wallet`,
  chainSwitchFailed: msg`Network switch failed`,
  gasFeeChanged: msg`Network fees changed before submission. Submit the deposit again to refresh the gas estimate.`,
  insufficientGasFunds: msg`Add a small amount of ETH to your wallet to pay the Arbitrum network fee.`,
  // 兜底：HL 拒绝包的原文为空时才用（正常路径透出 `hyperliquidRejectionMessage`）。
  exchangeRejected: msg`The funding request could not be completed.`,
  rateLimited: msg`Hyperliquid is busy. Try again in a moment.`,
  unknown: msg`The funding request could not be completed.`,
};

/** 确定没发出的钱包拒签（外部钱包充值 / 提现共用）。 */
const rejectedNothingSentMessage = msg`Rejected in your wallet. Nothing was sent.`;

function FundingErrorText({ summary, error }: { summary: string; error: Error }) {
  return (
    <span className="text-short text-label" data-testid="funding-wallet-error">
      <PresentationErrorMessage summary={summary} cause={error} />
    </span>
  );
}

interface FundingWalletErrorProps {
  error: Error;
  /** External deposit 可保证 provider 拒绝发生在 eth_sendTransaction 接受交易之前。 */
  isExternalDeposit?: boolean;
}

export function FundingWalletError({ error, isExternalDeposit = false }: FundingWalletErrorProps) {
  const { i18n } = useLingui();
  const { kind, exchangeMessage } = readFundingError(error);
  const summary = isAmbiguousUserSignedWrite(error)
    ? unconfirmedWriteText(i18n)
    : kind === "userRejected" && isExternalDeposit
      ? i18n._(rejectedNothingSentMessage)
      : kind === "exchangeRejected"
        ? (exchangeMessage ?? i18n._(fundingErrorMessages[kind]))
        : i18n._(fundingErrorMessages[kind]);

  return <FundingErrorText summary={summary} error={error} />;
}

interface WithdrawWalletErrorProps {
  error: Error;
}

/**
 * 提现写失败的错误区：确定没提交的钱包拒签说清账户变没变（`withdrawRejection`）——
 * 分离账户第二签被拒时第一腿 Spot→Perps 已落地，不能再说「Nothing was sent」。其余失败沿用通用文案。
 */
export function WithdrawWalletError({ error }: WithdrawWalletErrorProps) {
  const { i18n } = useLingui();
  const rejection = readFundingError(error).withdrawRejection;
  if (rejection === null) return <FundingWalletError error={error} />;

  const summary =
    rejection.kind === "nothingSent"
      ? i18n._(rejectedNothingSentMessage)
      : i18n._(
          msg({
            message: `Rejected in your wallet. No withdrawal was sent; ${ph({ amount: withThousands(safeBN(rejection.spotToPerpUsdc).toFixed()) })} USDC was moved from Spot to Perps.`,
          }),
        );
  return <FundingErrorText summary={summary} error={error} />;
}
