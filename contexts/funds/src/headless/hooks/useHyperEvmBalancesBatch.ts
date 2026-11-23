/**
 * useHyperEvmBalancesBatch —— EVM Transfer 下拉估值用的批量 EVM 侧余额（SIGLA-1293）。
 *
 * 一次 `readHyperEvmBalancesBatch`（内部走 multicall）代替逐项 `readHyperEvmBalances`，
 * 避免下拉候选集有 N 个币就发 N 次 RPC 往返。调用方按需控制 `assets`——传空数组即禁用
 * 查询（Portfolio 顶栏 / 余额行弹窗各自决定什么时候真的要这份数据）。
 */
import { useQuery } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { useAccountContext } from "@sigla/account";
import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";

import type { CoreEvmTransferAsset } from "../../domain/CoreEvmTransferAsset";
import { readHyperEvmBalancesBatch } from "../../infrastructure/HyperEvmReader";
import { useFundsIo } from "../providers/fundsIo";

export interface UseHyperEvmBalancesBatchResult {
  /** 按 tokenIndex 查 EVM 侧余额；未就绪或不在批次里为 `undefined`（区别于「查过是 0」）。 */
  readonly balanceFor: (tokenIndex: number) => BigNumber | undefined;
  readonly isLoading: boolean;
}

export function useHyperEvmBalancesBatch(
  assets: readonly CoreEvmTransferAsset[],
): UseHyperEvmBalancesBatchResult {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  const io = useFundsIo();
  const { masterWallet } = useAccountContext();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  const query = useQuery({
    queryKey: [
      "funds",
      "core-evm",
      "balances-batch",
      currentNetwork,
      masterWallet?.address,
      assets.map((asset) => asset.tokenIndex),
    ],
    enabled: masterWallet !== null && network.isCoreEvmTransferEnabled() && assets.length > 0,
    queryFn: () =>
      readHyperEvmBalancesBatch(io.createHyperEvmReader(network), masterWallet!.address, assets),
    refetchInterval: 15_000,
  });
  return {
    balanceFor: (tokenIndex) => query.data?.get(tokenIndex),
    isLoading: query.isLoading,
  };
}
