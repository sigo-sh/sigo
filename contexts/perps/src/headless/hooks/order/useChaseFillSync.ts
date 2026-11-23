import { useEffect } from "react";

import type { Address } from "@sigla/shared-kernel";

import type { ChaseRunner } from "../../../application/order/chase/ChaseRunner";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { PerpsSubscriptionRepository } from "../../../infrastructure/PerpsSubscriptionRepository";

export function useChaseFillSync(
  runner: ChaseRunner<PerpMarket> | null,
  sub: PerpsSubscriptionRepository,
  address: Address | undefined,
): void {
  useEffect(() => {
    if (!runner || !address) return;
    return sub.subscribeUserFills(address, (fills, isSnapshot) => {
      for (const fill of fills) {
        if (!fill.cloid) continue;
        runner.recordFillByCloid(fill.cloid, {
          fillId: fill.tid,
          size: fill.sz,
          price: fill.px,
          isSnapshot,
        });
      }
    });
  }, [address, runner, sub]);
}
