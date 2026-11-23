/**
 * Unit 收款卡片的在途充值读模型（两壳共用）：自己轮询用户地址下的 Unit operations（`useUnitOperations`），
 * 挑出本资产打进 Hyperliquid 的最新一笔可跟踪充值及其相位。挑选口径归 domain/unit；壳只渲染。
 */
import type { Address } from "@sigla/shared-kernel";

import { UNIT_HYPERLIQUID_DESTINATION_CHAIN } from "../../domain/unit/UnitGeneratedAddress";
import {
  trackableUnitOperation,
  unitOperationPhase,
  type UnitOperationPhase,
  type UnitOperationRecord,
} from "../../domain/unit/UnitOperation";
import { useUnitOperations } from "../hooks/useUnitOperations";

export interface TrackedUnitDeposit {
  readonly operation: UnitOperationRecord;
  readonly phase: UnitOperationPhase;
}

export interface UseTrackedUnitDepositOptions {
  /** 收款地址归属的 master；null ⇒ 不轮询、无在途充值。 */
  readonly masterAddress: Address | null;
  /** capability 的 vendor 资产符号（`vendorAssetSymbol ?? asset`）。 */
  readonly vendorAssetSymbol: string;
}

/** 没有可跟踪的充值 ⇒ null。 */
export function useTrackedUnitDeposit({
  masterAddress,
  vendorAssetSymbol,
}: UseTrackedUnitDepositOptions): TrackedUnitDeposit | null {
  const { operations } = useUnitOperations({ masterAddress, enabled: true });
  const operation = trackableUnitOperation(operations, {
    asset: vendorAssetSymbol,
    destinationChain: UNIT_HYPERLIQUID_DESTINATION_CHAIN,
  });
  return operation === null ? null : { operation, phase: unitOperationPhase(operation.state) };
}
