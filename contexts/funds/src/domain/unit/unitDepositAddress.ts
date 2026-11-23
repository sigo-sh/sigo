/**
 * unitDepositAddress — Unit 充值地址的按链格式校验（SIGLA-1398 包 G）。
 *
 * ADR-0146 维持「信任 Unit API 返回的地址」，但至少要挡「根本不是这条链的地址」——和提现目的地共用同一套
 * 按链格式校验器（EVM `viem isAddress` 含 checksum、BTC bech32/bech32m + 网络 hrp、Solana base58 32B、
 * Zcash t-addr 版本字节），不再另写一份。不合规 ⇒ 当作不可用，不展示。
 */
import type { Network } from "@sigla/shared-kernel";

import { validateUnitWithdrawDestination } from "./unitWithdrawDestination";

export function isValidUnitDepositAddress(
  chainId: string,
  address: string,
  network: Network,
): boolean {
  return validateUnitWithdrawDestination(chainId, address, network) === null;
}
