// Interest / Deposits & Withdrawals 的 Action / Source / Destination 令牌→文案表，与两表的
// 「Export as CSV」内容装配（SIGLA-1287）。列同表头、值同表格显示文本——同交易页历史表
// `accountHistoryCsv.ts` 口径（序列化走 shared-kernel `toCsv`，下载走 `@/account` 的
// `downloadHistoryCsv`/`historyCsvFileName`，同补 UTF-8 BOM）。这两张表是 Portfolio 独有 tab，
// 不进共享账户活动表家族，csv 装配落本页而非 account/。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type {
  PortfolioInterestActivityRow,
  PortfolioTransferActionToken,
  PortfolioTransferActivityRow,
  PortfolioTransferLocation,
} from "@sigla/portfolio";
import { toCsv } from "@sigla/shared-kernel";

/**
 * Action / Source / Destination 列的令牌→文案表（SIGLA-1286）：domain/headless 只发稳定令牌，
 * 不拼英文文案——本壳按令牌查这份表（同 `AccountOrderValue` / TWAP 状态令牌口径）。
 */
export const TRANSFER_ACTION_LABEL: Readonly<
  Record<PortfolioTransferActionToken, MessageDescriptor>
> = {
  deposit: msg`Deposit`,
  withdrawal: msg`Withdrawal`,
  welcomeBonus: msg`Initial Deposit`,
  send: msg({ message: "Send", context: "token-send-action" }),
  transfer: msg`Transfer`,
  subAccountTransfer: msg`Sub-account Transfer`,
  vaultCreate: msg`Create Vault`,
  vaultDeposit: msg`Vault Deposit`,
  vaultWithdrawal: msg`Vault Withdrawal`,
  vaultDistribution: msg`Vault Distribution`,
  vaultCommission: msg`Vault Commission`,
  earnSupply: msg`Supply`,
  earnBorrow: msg`Borrow`,
  earnRepay: msg`Repay`,
  earnWithdraw: msg`Withdraw`,
  liquidation: msg`Liquidation`,
  hip3LiquidatorDeposit: msg`HIP-3 Liquidator Deposit`,
  hip3LiquidatorWithdraw: msg`HIP-3 Liquidator Withdrawal`,
  spotGenesis: msg`Genesis Distribution`,
  gasAuctionDeploy: msg`Deploy Gas Auction`,
  gasAuctionPriority: msg`Priority Gas Auction`,
  rewardsClaim: msg`Rewards Claim`,
  accountActivationGas: msg`Account Activation Gas`,
  dexAbstractionActivation: msg`Activate Dex Abstraction`,
};

export const TRANSFER_LOCATION_LABEL: Readonly<
  Record<PortfolioTransferLocation, MessageDescriptor>
> = {
  trading: msg`Trading Account`,
  hyperevm: msg`HyperEVM`,
  arbitrum: msg`Arbitrum`,
  ethereum: msg`Ethereum`,
  base: msg`Base`,
  polygon: msg`Polygon`,
  staking: msg`Staking`,
  earn: msg`Earn`,
};

/** Interest（表头 `Time | Asset | Paid | Earned`，同 `InterestTable` 列）。 */
export function portfolioInterestCsv(
  rows: ReadonlyArray<PortfolioInterestActivityRow>,
  i18n: I18n,
): string {
  return toCsv(
    [i18n._(msg`Time`), i18n._(msg`Asset`), i18n._(msg`Paid`), i18n._(msg`Earned`)],
    rows.map((row) => [row.time, row.token, row.paid, row.earned]),
  );
}

/** Deposits & Withdrawals（表头 `Time | Status | Action | Source | Destination | Account Value Change | Fee`，同 `TransfersTable` 列）。 */
export function portfolioTransfersCsv(
  rows: ReadonlyArray<PortfolioTransferActivityRow>,
  i18n: I18n,
): string {
  return toCsv(
    [
      i18n._(msg`Time`),
      i18n._(msg`Status`),
      i18n._(msg`Action`),
      i18n._(msg`Source`),
      i18n._(msg`Destination`),
      i18n._(msg`Account Value Change`),
      i18n._(msg`Fee`),
    ],
    rows.map((row) => [
      row.time,
      row.status,
      i18n._(TRANSFER_ACTION_LABEL[row.action]),
      i18n._(TRANSFER_LOCATION_LABEL[row.source]),
      i18n._(TRANSFER_LOCATION_LABEL[row.destination]),
      row.valueChange,
      row.fee,
    ]),
  );
}
