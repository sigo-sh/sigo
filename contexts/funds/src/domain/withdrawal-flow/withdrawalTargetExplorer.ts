import type { Network } from "@sigla/shared-kernel";

import { ARBITRUM_EXPLORER_URL } from "../arbitrumExplorer";
import { HYPEREVM_EXPLORER_URL } from "../hyperEvmExplorer";
import type { WithdrawalFlowTargetNetwork } from "./WithdrawalFlow";

/** 目标链区块浏览器；没有可用浏览器为 `null`。 */
const TARGET_EXPLORER_URL: Record<WithdrawalFlowTargetNetwork, Record<Network, string | null>> = {
  arbitrum: ARBITRUM_EXPLORER_URL,
  hyperevm: HYPEREVM_EXPLORER_URL,
};

/**
 * 目标链上入账 tx 的浏览器链接（回执的目标链交易行）；打不开时 `null`。
 *
 * HyperEVM 的入账是 system tx：mainnet hyperevmscan 用另一套 hash 索引 system tx，RPC
 * `eth_getSystemTxsByBlockNumber` 给出的 hash 在它上面是「Transaction Hash not found」
 * （docs/spikes/hl-hyperevm-withdraw-shape/FINDINGS.md 追加样本）⇒ 按 ADR-0159 决策 10 两网都不给链接。
 */
export function withdrawalTargetTxUrl(
  targetNetwork: WithdrawalFlowTargetNetwork,
  network: Network,
  txHash: string,
): string | null {
  if (targetNetwork === "hyperevm") return null;
  return `${TARGET_EXPLORER_URL[targetNetwork][network]}/tx/${txHash}`;
}

/** 目的地址在目标链浏览器上的代币入账页（较慢时给用户自己盯）；无浏览器时 `null`。 */
export function withdrawalTargetAddressUrl(
  targetNetwork: WithdrawalFlowTargetNetwork,
  network: Network,
  address: string,
): string | null {
  const explorer = TARGET_EXPLORER_URL[targetNetwork][network];
  return explorer === null ? null : `${explorer}/address/${address}#tokentxns`;
}
