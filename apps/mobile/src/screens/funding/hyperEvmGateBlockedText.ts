// HyperEVM 提交前闸挡下的原因文案（ADR-0159 决策 9）：都发生在签名之前，确定什么都没发出。
// HyperEVM 提现面板与 EVM ⇄ Core 划转 sheet 的 USDC Spot→EVM 是同一条链上动作，文案单一出处（逐字同 web）。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { HyperEvmWithdrawalGateBlock } from "@sigla/funds";

export function hyperEvmGateBlockedText(i18n: I18n, reason: HyperEvmWithdrawalGateBlock): string {
  switch (reason) {
    case "coreDepositWalletPaused":
      return i18n._(msg`Circle has paused USDC withdrawals to HyperEVM. Nothing was sent.`);
    case "usdcPaused":
      return i18n._(msg`Circle has paused USDC on HyperEVM. Nothing was sent.`);
    case "recipientBlacklisted":
      return i18n._(msg`This address can't receive USDC on HyperEVM. Nothing was sent.`);
    case "unreadable":
      return i18n._(
        msg`We couldn't check HyperEVM before sending. Nothing was sent — try again in a moment.`,
      );
  }
}
