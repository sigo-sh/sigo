import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import type { VaultDetail } from "../Vault";

/** 官方前端按 day 的最后账户价值分档；无该点时默认5，不用 stats-data TVL。 */
export function vaultDepositMinimumUsd(detail: Pick<VaultDetail, "portfolio">): BigNumber {
  const currentValue = detail.portfolio
    .find(({ range }) => range === "day")
    ?.accountValueHistory.at(-1)?.value;
  return new BigNumber(safeBN(currentValue).gt("100000000") ? "10" : "5");
}
