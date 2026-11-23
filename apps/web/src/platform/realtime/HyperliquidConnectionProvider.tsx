import type { ReactNode } from "react";

import type { HyperliquidConnectionStatusSource } from "@sigla/shared-kernel";

import { HyperliquidConnectionContext } from "./hyperliquidConnectionContext";

interface HyperliquidConnectionProviderProps {
  readonly children: ReactNode;
  /** `HyperliquidRealtimeRuntime.connection`：壳级挂一次，全局指示读它（ADR-0324 决定 6）。 */
  readonly source: HyperliquidConnectionStatusSource;
}

export function HyperliquidConnectionProvider({
  children,
  source,
}: HyperliquidConnectionProviderProps) {
  return (
    <HyperliquidConnectionContext.Provider value={source}>
      {children}
    </HyperliquidConnectionContext.Provider>
  );
}
