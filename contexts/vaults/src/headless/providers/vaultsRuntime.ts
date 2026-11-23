import type { HyperliquidRealtime, Network } from "@sigla/shared-kernel";

import {
  VaultAccountActivityRepository,
  type VaultActivityInfoClient,
} from "../../infrastructure/VaultAccountActivityRepository";
import {
  VaultAccountStateRepository,
  type VaultAccountInfoClient,
} from "../../infrastructure/VaultAccountStateRepository";
import {
  VaultsInfoRepository,
  type VaultsInfoClient,
} from "../../infrastructure/VaultsInfoRepository";
import { VaultsStatsRepository } from "../../infrastructure/VaultsStatsRepository";

export interface VaultsRuntime {
  readonly info: VaultsInfoRepository;
  readonly stats: VaultsStatsRepository;
  readonly accountState: VaultAccountStateRepository;
  readonly accountActivity: VaultAccountActivityRepository;
}

/** WS 单连接（`HyperliquidRealtime`）由壳持有并注入，与其它 HL context 共用（ADR-0135）。 */
export interface VaultsRuntimeDeps extends HyperliquidRealtime {
  readonly infoClient: VaultsInfoClient & VaultAccountInfoClient & VaultActivityInfoClient;
  /** 当前 HL 网络：stats-data 端点按网络分段，由本 runtime 自行拼出（壳不感知端点）。 */
  readonly network: Network;
}

const STATS_DATA_BASE_URL = "https://stats-data.hyperliquid.xyz";

function statsNetworkSegment(network: Network): "Mainnet" | "Testnet" {
  return network === "mainnet" ? "Mainnet" : "Testnet";
}

function vaultStatsUrl(network: Network): string {
  return `${STATS_DATA_BASE_URL}/${statsNetworkSegment(network)}/vaults`;
}

export function createVaultsRuntime(deps: VaultsRuntimeDeps): VaultsRuntime {
  return {
    info: new VaultsInfoRepository(deps.infoClient),
    stats: new VaultsStatsRepository({ statsUrl: vaultStatsUrl(deps.network) }),
    accountState: new VaultAccountStateRepository({
      info: deps.infoClient,
      transport: deps.transport,
      subscriptionClient: deps.subscriptionClient,
    }),
    accountActivity: new VaultAccountActivityRepository({
      info: deps.infoClient,
      transport: deps.transport,
      subscriptionClient: deps.subscriptionClient,
    }),
  };
}
