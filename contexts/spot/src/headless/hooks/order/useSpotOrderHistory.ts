import { useQuery } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import type { SpotHistoricalOrder } from "../../../domain/entities/SpotHistoricalOrder";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

export function useSpotOrderHistory(address: Address | undefined): {
  readonly data: ReadonlyArray<SpotHistoricalOrder>;
  readonly isLoading: boolean;
  /** 已有成功快照；零行与「还没到 / 失败兜了空数组」靠它区分（SIGLA-519 口径）。 */
  readonly hasSnapshot: boolean;
  readonly isError: boolean;
  readonly refetch: () => Promise<unknown>;
} {
  const runtime = useSpotRuntime();
  const query = useQuery({
    queryKey: ["spot", "order-history", address, runtime.info],
    queryFn: ({ signal }) => runtime.info.getHistoricalOrders(address!, signal),
    enabled: address !== undefined,
    refetchInterval: false,
  });
  return {
    data: query.data ?? [],
    isLoading: query.isLoading,
    hasSnapshot: query.data !== undefined,
    isError: query.isError,
    refetch: () => query.refetch(),
  };
}
