import { createContext, useContext } from "react";

import type { ChaseRunner, ChaseSession } from "../../application/order/chase/ChaseRunner";
import type { PerpMarket } from "../../domain/entities/PerpMarket";

export const ChaseRunnerContext = createContext<ChaseRunner<PerpMarket> | null>(null);
export const ChaseHistoryContext = createContext<ReadonlyArray<ChaseSession<PerpMarket>>>([]);

export function useChaseRunner(): ChaseRunner<PerpMarket> | null {
  return useContext(ChaseRunnerContext);
}

export function useRebuiltChaseHistory(): ReadonlyArray<ChaseSession<PerpMarket>> {
  return useContext(ChaseHistoryContext);
}
