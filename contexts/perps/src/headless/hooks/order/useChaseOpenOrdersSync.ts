import { useEffect, useRef } from "react";

import type { Address, Cloid } from "@sigla/shared-kernel";

import type { ChaseRunner } from "../../../application/order/chase/ChaseRunner";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { PerpsSubscriptionRepository } from "../../../infrastructure/PerpsSubscriptionRepository";

/**
 * 腿被外部撤掉/改掉的侦测信号源：复用账户已有的 openOrders 订阅（不另开 WS，ADR），
 * 把「上一帧还在、这一帧权威簿上消失」的 cloid 报给 Runner 去核实终态（SIGLA-1316）。
 */
export function useChaseOpenOrdersSync(
  runner: ChaseRunner<PerpMarket> | null,
  sub: PerpsSubscriptionRepository,
  address: Address | undefined,
): void {
  const lastSeen = useRef<ReadonlySet<Cloid>>(new Set<Cloid>());
  useEffect(() => {
    lastSeen.current = new Set<Cloid>();
    if (!runner || !address) return;
    return sub.subscribeOpenOrders(address, (orders) => {
      const nextCloids = new Set<Cloid>();
      for (const order of orders) if (order.cloid) nextCloids.add(order.cloid);
      const disappeared = [...lastSeen.current].filter((cloid) => !nextCloids.has(cloid));
      lastSeen.current = nextCloids;
      if (disappeared.length > 0) runner.reportDisappearedLegs(disappeared);
    });
  }, [address, runner, sub]);
}
