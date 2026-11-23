/**
 * useWalletNativeBalance — 钱包 Arbitrum 原生 ETH 余额查询 hook。
 *
 * embedded 自动桥的 gas 充足性数据源。公共 RPC 只读，仿 `useWalletUsdcBalance`；
 * 自动桥要等用户转入 ETH，故支持周期轮询。网络切换经 query key 自然失效。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import { useFundsIo } from "../providers/fundsIo";

export interface UseWalletNativeBalanceOptions {
  /** 查询目标地址；null = 钱包未就绪，禁用查询。 */
  readonly address: Address | null;
  /** 周期轮询间隔（ms）；缺省/false 不轮询。 */
  readonly refetchInterval?: number | false;
}

export function useWalletNativeBalance({
  address,
  refetchInterval,
}: UseWalletNativeBalanceOptions): UseQueryResult<BigNumber, Error> {
  const { network } = usePlatformRuntime();
  const io = useFundsIo();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  return useQuery<BigNumber, Error>({
    queryKey: ["wallet-native-balance", network.getRpcUrl(), address],
    enabled: address !== null,
    refetchInterval: refetchInterval ?? false,
    queryFn: () => {
      if (!address) {
        throw new Error("useWalletNativeBalance: address not ready");
      }
      return io.readWalletNativeBalance(network, address);
    },
  });
}
