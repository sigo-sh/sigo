import { msg } from "@lingui/core/macro";

/** “断开并清除”旅程复用的稳定 catalog 源串。 */
export const accountSecurityMessages = {
  disconnectAndClear: msg`Disconnect and clear`,
  clearLocalAgentKey: msg`This destroys the local agent key saved in this browser.`,
  reauthorizationRequired: msg`The next connection will generate a new agent and require you to authorize it again.`,
  noOnchainRevoke: msg`This action does not revoke the current agent on Hyperliquid.`,
  reauthorizationInvalidatesOldKey: msg`Reauthorizing the same agent name will replace the old agent.`,
} as const;
