import type { Network } from "@sigla/shared-kernel";

import { ARBITRUM_EXPLORER_URL } from "../arbitrumExplorer";
import { HYPEREVM_EXPLORER_URL } from "../hyperEvmExplorer";
import type { DepositFlowSourceNetwork } from "./DepositFlow";

/** 来源链区块浏览器。 */
const SOURCE_EXPLORER_URL: Record<DepositFlowSourceNetwork, Record<Network, string | null>> = {
  arbitrum: ARBITRUM_EXPLORER_URL,
  hyperevm: HYPEREVM_EXPLORER_URL,
};

/** 来源链上充值 tx 的浏览器链接（时间线第一步 / 较慢提示 / 到账汇总的 Transaction 行）；无浏览器时 `null`。 */
export function depositSourceTxUrl(
  sourceNetwork: DepositFlowSourceNetwork,
  network: Network,
  txHash: string,
): string | null {
  const explorer = SOURCE_EXPLORER_URL[sourceNetwork][network];
  return explorer === null ? null : `${explorer}/tx/${txHash}`;
}
