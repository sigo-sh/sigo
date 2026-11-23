/**
 * useUserFees(addr) —— 用户实际生效 perp 费率（taker/maker）查询（perps ui）。
 * 源 `PerpsInfoRepository.getUserFees`（HL `userFees`，staking 折扣协议已含、referral 折扣由 ACL 叠加）。
 * 费率随 14d 量级缓慢变化，长缓存即可。
 */
import { useQuery } from "@tanstack/react-query";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import type { UserFees } from "../../../domain/entities/AccountDto";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

export function useUserFees(addr: Address | undefined, demand: MarketDataDemand) {
  const { info } = usePerpsRuntime();
  return useQuery<UserFees>({
    queryKey: ["perps", "userFees", addr, info],
    queryFn: () => {
      if (!addr) throw new Error("useUserFees: no address");
      return info.getUserFees(addr);
    },
    ...demandQueryGates(demand, addr !== undefined),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}
