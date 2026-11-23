import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import type { Address } from "@sigla/shared-kernel";

import {
  observedVaultAddresses,
  projectVaultAccountState,
} from "../../application/vaultAccountState";
import type { VaultDetail } from "../../domain/Vault";
import type { VaultAccountState, VaultAddressSnapshot } from "../../domain/VaultAccountState";
import { useVaultsRuntime } from "../providers/vaultsRuntimeSlot";

export interface VaultAccountStateRead {
  /** 全部被观察地址的首帧到齐前为 undefined。 */
  readonly state: VaultAccountState | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly refetch: () => void;
}

function vaultAccountStateQueryKey(addresses: readonly Address[]) {
  return ["vaults", "accountState", ...addresses] as const;
}

/**
 * Vault 详情底部的 Vault Account State（两壳共用）：Parent Vault = 自身 + 全部 Component Vault，
 * 普通 vault = 只有自身——同一条路径，不写特判。
 *
 * 取数：HTTP 并发读全部地址作首帧；之后共享 WS 连接上按地址订阅 `clearinghouseState` / `spotState`，
 * 逐地址替换快照再整体重投影（计数与行同源：壳只读 `state.positions` / `state.*Balances`）。
 */
export function useVaultAccountState(
  detail: Pick<VaultDetail, "id" | "componentVaultAddresses"> | null | undefined,
): VaultAccountStateRead {
  const runtime = useVaultsRuntime();
  const queryClient = useQueryClient();
  const addresses = observedVaultAddresses(detail);
  const addressesKey = addresses.join(",");

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- runtime 与 Provider 同寿；地址集合才是查询身份
  const query = useQuery({
    queryKey: vaultAccountStateQueryKey(addresses),
    queryFn: () => runtime.accountState.read(addresses),
    select: projectVaultAccountState,
    enabled: addresses.length > 0,
    staleTime: 30_000,
  });

  // 外部系统订阅（WS）：每帧替换该地址那一侧的快照；首帧未到时丢弃（HTTP 首帧会补上，WS 约 5s 一帧）。
  useEffect(() => {
    if (addressesKey === "") return undefined;
    const observed = addressesKey.split(",") as Address[];
    const queryKey = vaultAccountStateQueryKey(observed);
    const patch = (address: Address, next: Partial<VaultAddressSnapshot>): void => {
      queryClient.setQueryData<readonly VaultAddressSnapshot[]>(queryKey, (previous) =>
        previous?.map((snapshot) =>
          snapshot.address === address ? { ...snapshot, ...next } : snapshot,
        ),
      );
    };
    return runtime.accountState.subscribe(observed, {
      onPerp: (address, perp) => patch(address, { perp }),
      onSpot: (address, spot) => patch(address, { spot }),
    });
  }, [runtime, queryClient, addressesKey]);

  return {
    state: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: () => {
      void query.refetch();
    },
  };
}
