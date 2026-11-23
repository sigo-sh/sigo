import type { Address } from "@sigla/shared-kernel";

import {
  CoreTokenSendHistory,
  type CoreTokenSendLedgerUpdate,
} from "../../domain/core-token-send/CoreTokenSendHistory";

export interface CoreTokenSendHistoryClient {
  userNonFundingLedgerUpdates(params: {
    readonly user: Address;
  }): Promise<readonly CoreTokenSendLedgerUpdate[]>;
}

export interface CoreTokenSendSubAccountClient {
  subAccounts(params: {
    readonly user: Address;
  }): Promise<readonly { readonly subAccountUser: Address }[] | null>;
}

/**
 * 读取 HL non-funding ledger 并建立 Core Token Send 的账户转账读模型。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-a-users-funding-history-or-non-funding-ledger-updates
 */
export async function readCoreTokenSendHistory(
  client: CoreTokenSendHistoryClient,
  user: Address,
): Promise<CoreTokenSendHistory> {
  const updates = await client.userNonFundingLedgerUpdates({ user });
  return new CoreTokenSendHistory(updates);
}

export async function readCoreTokenSendSubAccountAddresses(
  client: CoreTokenSendSubAccountClient,
  user: Address,
): Promise<readonly Address[]> {
  const subAccounts = await client.subAccounts({ user });
  return subAccounts?.map(({ subAccountUser }) => subAccountUser) ?? [];
}
