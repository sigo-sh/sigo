import BigNumber from "bignumber.js";

import type { VaultPortfolioSnapshot } from "../Vault";

/** 详情 TVL 与列表 discovery 解耦；末点缺失或无效时保留无值，真实零不丢失。 */
export function vaultDetailTvlUsd(portfolio: readonly VaultPortfolioSnapshot[]): string | null {
  const raw = portfolio
    .find((snapshot) => snapshot.range === "allTime")
    ?.accountValueHistory.at(-1)?.value;
  if (raw === undefined) return null;
  const value = new BigNumber(raw);
  return value.isFinite() && value.gte(0) ? value.toFixed() : null;
}
