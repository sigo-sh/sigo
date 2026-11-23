/** Lending 读 runtime 的纯装配；生产 adapter 与生命周期由壳的注入层持有。 */

import type { InfoClient } from "@nktkas/hyperliquid";

import type { HyperliquidRealtime } from "@sigla/shared-kernel";

import { EarnActionLedgerRepository } from "../infrastructure/EarnActionLedgerRepository";
import { LendingRepository } from "../infrastructure/LendingRepository";

/** Lending info 读口（reserves / 账户状态 / Interest）：生产为 `LendingRepository`，测试摆设可替换。 */
export type LendingInfoReader = Pick<
  LendingRepository,
  "getReserves" | "getAccountState" | "getInterestHistory"
>;

/** Earn Action 账本读口（REST 全量 + WS 增量）：生产为 `EarnActionLedgerRepository`。 */
export type EarnActionLedgerReader = Pick<EarnActionLedgerRepository, "read" | "subscribe">;

export interface LendingRuntime {
  readonly info: LendingInfoReader;
  readonly ledger: EarnActionLedgerReader;
  /** 写离线预检（ADR-0187 决策 5），与 perps / spot 同一信号：离线不调写口。 */
  readonly isOnline: () => boolean;
}

/** Earn Action 账本订阅走壳级共享 transport（ADR-0165 §4），不自开 WS。 */
export interface LendingRuntimeDeps extends HyperliquidRealtime {
  readonly infoClient: InfoClient;
  readonly isOnline: () => boolean;
}

export function createLendingRuntime(deps: LendingRuntimeDeps): LendingRuntime {
  return {
    info: new LendingRepository(deps.infoClient),
    ledger: new EarnActionLedgerRepository(deps, deps.infoClient),
    isOnline: deps.isOnline,
  };
}
