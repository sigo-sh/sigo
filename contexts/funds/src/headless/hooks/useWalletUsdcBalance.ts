/**
 * useWalletUsdcBalance — master 钱包 Arbitrum USDC 余额查询 hook（充值 MAX 数据源）。
 *
 * 公共 RPC 只读，开 modal 时才挂载本 hook 即只拉一次；网络切换经 query key 自然失效。
 */
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { Address } from "@sigla/shared-kernel";

import {
  getDefaultFundingRoute,
  getFundingRoutes,
  type FundingRoute,
} from "../../domain/FundingRoute";
import { defaultUsdcRouting } from "../../domain/usdcRouting";
import { useFundsIo } from "../providers/fundsIo";

export interface UseWalletUsdcBalanceOptions {
  /** 查询目标地址（master）；null = 钱包未就绪，禁用查询。 */
  readonly address: Address | null;
  /** route 覆盖；缺省取当前网络默认 route。 */
  readonly route?: FundingRoute;
  /** 周期轮询间隔（ms）；缺省/false 不轮询（开 modal 拉一次的 external MAX 用法）。embedded 自动桥要等到账，传间隔轮询。 */
  readonly refetchInterval?: number | false;
}

export function walletUsdcBalanceQueryKey(route: FundingRoute, address: Address | null) {
  return ["wallet-usdc-balance", route.id, route.balance.tokenAddress, address] as const;
}

export function useWalletUsdcBalance({
  address,
  route: routeOverride,
  refetchInterval,
}: UseWalletUsdcBalanceOptions): UseQueryResult<BigNumber, Error> {
  const { network } = usePlatformRuntime();
  const io = useFundsIo();
  const route =
    routeOverride ??
    getDefaultFundingRoute(getFundingRoutes(network, "deposit", defaultUsdcRouting(network)));
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  return useQuery<BigNumber, Error>({
    // 用 rpcUrl 字符串而非 network 对象做 key：平台 runtime 的 NetworkConfig 切网是原地变更，对象身份不变
    queryKey: walletUsdcBalanceQueryKey(route, address),
    enabled: address !== null,
    refetchInterval: refetchInterval ?? false,
    queryFn: () => {
      if (!address) {
        throw new Error("useWalletUsdcBalance: address not ready");
      }
      return io.readWalletUsdcBalance(route, address);
    },
  });
}
