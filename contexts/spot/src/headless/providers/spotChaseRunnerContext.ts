import { createContext, useContext } from "react";

import type { ChaseRunner, ChaseSession } from "@sigla/trading-kernel";

import type { SpotMarket } from "../../domain/entities/SpotMarket";

export const SpotChaseRunnerContext = createContext<ChaseRunner<SpotMarket> | null>(null);

export function useSpotChaseRunner(): ChaseRunner<SpotMarket> | null {
  return useContext(SpotChaseRunnerContext);
}

export type SpotChaseSession = ChaseSession<SpotMarket>;
