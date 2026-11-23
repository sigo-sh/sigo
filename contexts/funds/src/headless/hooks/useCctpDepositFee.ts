import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import type { FundingRoute } from "../../domain/FundingRoute";
import { useFundsIo } from "../providers/fundsIo";

export function useCctpDepositFee(
  route: FundingRoute,
  enabled = true,
): UseQueryResult<BigNumber | null, Error> {
  const io = useFundsIo();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- io 是 FundsRuntime 注入的页面常量（同 network），不参与缓存身份
  return useQuery<BigNumber | null, Error>({
    queryKey: [
      "cctp-deposit-fee",
      route.id,
      route.network,
      route.id === "cctp" ? route.deposit.feeApiUrl : null,
    ],
    queryFn: () =>
      route.id === "cctp" ? io.readCctpDepositFee(route.deposit.feeApiUrl) : Promise.resolve(null),
    enabled: enabled && route.id === "cctp",
    staleTime: 60_000,
    refetchInterval: enabled && route.id === "cctp" ? 60_000 : false,
  });
}
