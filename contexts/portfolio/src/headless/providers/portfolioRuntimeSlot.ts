import { createRuntimeSlot, useRuntime } from "@sigla/runtime-registry";

import type { PortfolioRuntime } from "./portfolioRuntime";

export const portfolioRuntimeSlot = createRuntimeSlot<PortfolioRuntime>("portfolio");

export function usePortfolioRuntime(): PortfolioRuntime {
  return useRuntime(portfolioRuntimeSlot);
}
