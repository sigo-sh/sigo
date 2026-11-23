import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { EarnActionLedgerReader, LendingInfoReader, LendingRuntime } from "./lendingRuntime";

export const lendingRuntimeSlot = createRuntimeSlot<LendingRuntime>("lending");

export function useLendingRepository(): LendingInfoReader {
  return useRuntime(lendingRuntimeSlot).info;
}

export function useEarnActionLedger(): EarnActionLedgerReader {
  return useRuntime(lendingRuntimeSlot).ledger;
}

/** 写离线预检信号（壳注入，与 perps / spot 同源）。 */
export function useLendingIsOnline(): () => boolean {
  return useRuntime(lendingRuntimeSlot).isOnline;
}
