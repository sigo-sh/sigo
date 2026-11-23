import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { WalletErrorKind } from "@sigla/account";

export const walletErrorMessages: Record<WalletErrorKind, MessageDescriptor> = {
  userRejected: msg`Request rejected in your wallet`,
  chainSwitchFailed: msg`Network switch failed`,
  needsDeposit: msg`Deposit funds before enabling trading`,
  builderApprovalLimit: msg`Your account has reached Hyperliquid's limit for builder fee approvals. Revoke an approval you no longer use, then try again.`,
  extraAgentAlreadyUsed: msg`This account already has an active trading agent`,
  agentLimitReached: msg`This account has reached Hyperliquid's limit for API wallets. Remove one you no longer use in API wallets, then try again.`,
  nonceConflict: msg`Another request used the same nonce. Please try again`,
  agentInvalid: msg`Your trading agent is no longer valid. Re-authorize to continue.`,
  contractWalletUnsupported: msg`Contract wallets are not supported`,
  unknown: msg`Something went wrong. Please try again`,
};
