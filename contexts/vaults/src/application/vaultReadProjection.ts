import { isValidAddress, type Address } from "@sigla/shared-kernel";

import type { VaultDetail, VaultDiscoveryItem, VaultPersonalPerformance } from "../domain/Vault";
import type { VaultLedgerEvent } from "../domain/VaultLedgerEvent";
import { findVaultDiscoveryItem } from "./vaultDetail";
import { mapVaultDetail, type RawVaultDetail } from "./vaultDetailMapper";
import { deriveVaultPersonalPerformance } from "./vaultPersonalPerformance";

export interface VaultReadRepositories {
  readonly info: {
    readonly getVaultDetails: (
      vaultAddress: Address,
      user: Address | undefined,
    ) => Promise<RawVaultDetail | null>;
    readonly getVaultLedgerHistory: (
      user: Address,
      startTime?: number,
    ) => Promise<readonly VaultLedgerEvent[]>;
  };
}

interface VaultPersonalPerformanceRequest {
  readonly detail: VaultDetail;
  readonly user: Address;
  readonly vaultAddress: Address;
  readonly startTime: number;
}

export interface VaultPersonalPerformanceReadPlan {
  readonly vaultAddress: Address | undefined;
  readonly startTime: number | undefined;
  readonly request: VaultPersonalPerformanceRequest | null;
  readonly enabled: boolean;
}

/** 详情的 HL 原始读；非地址直接 null，不打 live repository。 */
export async function loadRawVaultDetail(
  repositories: VaultReadRepositories,
  vaultId: string,
  user: Address | undefined,
): Promise<RawVaultDetail | null> {
  if (!isValidAddress(vaultId)) return null;
  return repositories.info.getVaultDetails(vaultId, user);
}

/**
 * 详情投影 = HL `vaultDetails` × discovery（stats-data，与列表同源）。
 * discovery 未到 / 失败 / 不含该 vault 时，discovery 派生字段落「无数据」而非伪零（SIGLA-991）。
 */
export function projectVaultDetail(
  raw: RawVaultDetail | null,
  discoveryItems: readonly VaultDiscoveryItem[] | undefined,
): VaultDetail | null {
  if (!raw) return null;
  const discovery = discoveryItems
    ? findVaultDiscoveryItem(discoveryItems, raw.vaultAddress)
    : undefined;
  return mapVaultDetail(raw, discovery);
}

export function prepareVaultPersonalPerformanceRead(
  detail: VaultDetail | null | undefined,
  user: Address | undefined,
): VaultPersonalPerformanceReadPlan {
  const vaultAddress = detail && isValidAddress(detail.id) ? detail.id : undefined;
  const timestamps =
    detail?.portfolio.flatMap((snapshot) =>
      snapshot.accountValueHistory.map((point) => point.timestamp),
    ) ?? [];
  const startTime = timestamps.reduce<number | undefined>(
    (earliest, timestamp) =>
      earliest === undefined || timestamp < earliest ? timestamp : earliest,
    detail?.followerState?.vaultEntryTime,
  );
  const request =
    detail && user && vaultAddress && startTime !== undefined
      ? { detail, user, vaultAddress, startTime }
      : null;
  return {
    vaultAddress,
    startTime,
    request,
    enabled: request !== null && detail?.followerState != null,
  };
}

export async function loadVaultPersonalPerformance(
  repositories: Pick<VaultReadRepositories, "info">,
  request: VaultPersonalPerformanceRequest,
): Promise<VaultPersonalPerformance | null> {
  const [followerLedger, vaultLedger] = await Promise.all([
    repositories.info.getVaultLedgerHistory(request.user, request.startTime),
    repositories.info.getVaultLedgerHistory(request.vaultAddress, request.startTime),
  ]);
  return deriveVaultPersonalPerformance(request.detail, followerLedger, vaultLedger);
}
