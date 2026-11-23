import { useEffect } from "react";

import type { Address } from "@sigla/shared-kernel";
import type { ChaseRunner } from "@sigla/trading-kernel";

import type { SpotMarket } from "../../../domain/entities/SpotMarket";
import type { SpotSubscriptionRepository } from "../../../infrastructure/SpotSubscriptionRepository";

export function useSpotChaseFillSync(
  runner: ChaseRunner<SpotMarket> | null,
  sub: SpotSubscriptionRepository,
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
