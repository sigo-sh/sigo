/** 提现目的地（ADR-0160）的展示文案：输入框下的原因 + CTA 概括；判定本身在 `@sigla/funds`。 */
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { WithdrawDestinationEntry, WithdrawDestinationIssue } from "@sigla/funds";

/** `empty` 不印错误（CTA 已提示填写）；其余各给可读原因。 */
export function withdrawDestinationIssueText(
  i18n: I18n,
  issue: WithdrawDestinationIssue | null,
): string | null {
  switch (issue) {
    case null:
    case "empty":
      return null;
    case "invalid-format":
      return i18n._(
        msg`Enter a valid address (0x followed by 40 hex characters). Check for typos.`,
      );
    case "zero-address":
      return i18n._(msg`This is the zero address. Funds sent here are lost.`);
    case "hypercore-system-address":
      return i18n._(
        msg`This is a Hyperliquid system address, not a wallet. Funds sent here are lost.`,
      );
    case "bridge-contract":
      return i18n._(msg`This is a bridge contract, not a wallet. Funds sent here are lost.`);
    case "usdc-contract":
      return i18n._(msg`This is the USDC token contract, not a wallet. Funds sent here are lost.`);
    case "own-master":
      return i18n._(
        msg`Withdrawing to yourself is not allowed because it would automatically trigger a deposit. Please enter a different address.`,
      );
  }
}

/**
 * CTA 上的目的地阻塞原因（金额已合法时才轮到它）；`null` = 目的地不挡提交。
 * 原因细节在输入框下方，CTA 只给一句概括。
 */
export function withdrawDestinationCtaText(
  i18n: I18n,
  entry: WithdrawDestinationEntry,
): string | null {
  if (entry.issue === "empty") return i18n._(msg`Enter a destination address`);
  if (entry.issue !== null) return i18n._(msg`Invalid destination address`);
  if (entry.screening.status === "checking") return i18n._(msg`Checking address…`);
  return null;
}
