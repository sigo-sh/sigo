import { useQuery } from "@tanstack/react-query";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

/**
 * 地址的首笔成交时刻（毫秒）：`userFillsByTime` 从 0 起读首页。
 * 没有成交返回 `null`，读失败保持 error 由调用方决定不展示——不拿「未知」冒充「没交易」。
 */
export function useFirstFillAt(addr: Address | undefined, demand: MarketDataDemand) {
  const { info } = usePerpsRuntime();
  return useQuery<number | null>({
    queryKey: ["perps", "firstFillAt", addr, info],
    queryFn: ({ signal }) => {
      if (!addr) throw new Error("useFirstFillAt: no address");
      return info.getFirstFillAt(addr, signal);
    },
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    ...demandQueryGates(demand, addr !== undefined),
  });
}
