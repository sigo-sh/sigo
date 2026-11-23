import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork, usePlatformRuntime } from "@sigla/runtime-registry";
import {
  demandQueryGates,
  type Address,
  type MarketDataDemand,
  type NetworkConfig,
} from "@sigla/shared-kernel";

import {
  accountTypeFromAbstraction,
  type AccountAbstractionMode,
  type AccountType,
} from "../../domain/accountAbstraction";
import { ACCOUNT_MODE_QUERY_KEY } from "../../infrastructure/accountModeQueryKey";
import {
  createAccountModeRepository,
  type AccountModeRepository,
} from "../../infrastructure/AccountModeRepository";
import { useAccountContext } from "../providers/accountContext";

// 按平台 runtime 的 NetworkConfig 一份（页面生命周期常量，ADR-0019），读写共用同一个 repository。
const repositories = new WeakMap<NetworkConfig, AccountModeRepository>();

function repositoryFor(network: NetworkConfig): AccountModeRepository {
  let repository = repositories.get(network);
  if (repository === undefined) {
    repository = createAccountModeRepository(network);
    repositories.set(network, repository);
  }
  return repository;
}

/** 给某 NetworkConfig 预置 repository（`/testing` 门经它摆 HL 读写替身，真 hook 照跑）。 */
export function seedAccountModeRepository(
  network: NetworkConfig,
  repository: AccountModeRepository,
): void {
  repositories.set(network, repository);
}

export function useAccountMode(address: Address | undefined, demand: MarketDataDemand) {
  const { network } = usePlatformRuntime();
  const currentNetwork = useCurrentNetwork();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- NetworkConfig 是页面生命周期常量（ADR-0019），由 key 内的 currentNetwork 唯一派生
  return useQuery<AccountAbstractionMode>({
    queryKey: [...ACCOUNT_MODE_QUERY_KEY, address, currentNetwork],
    queryFn: () => {
      if (!address) throw new Error("useAccountMode: no address");
      return repositoryFor(network).getMode(address);
    },
    ...demandQueryGates(demand, address !== undefined),
    staleTime: 60_000,
  });
}

export function useChangeAccountType(currentMode: AccountAbstractionMode | undefined) {
  const { masterWallet, nextMasterNonce } = useAccountContext();
  const accountModeRepository = repositoryFor(usePlatformRuntime().network);
  const queryClient = useQueryClient();

  return useMutation<boolean, Error, AccountType>({
    mutationKey: ["account", "change-type", masterWallet?.address],
    mutationFn: async (nextType) => {
      if (!masterWallet) throw new Error("Master wallet not ready");
      if (currentMode !== undefined && accountTypeFromAbstraction(currentMode) === nextType) {
        return false;
      }
      await accountModeRepository.changeType(masterWallet, nextMasterNonce, nextType);
      return true;
    },
    onSuccess: async (didChange) => {
      if (!didChange) return;
      await queryClient.invalidateQueries({ queryKey: ACCOUNT_MODE_QUERY_KEY });
    },
  });
}
