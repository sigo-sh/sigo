import { createContext } from "react";

import type { HyperliquidConnectionStatusSource } from "@sigla/shared-kernel";

export const HyperliquidConnectionContext = createContext<HyperliquidConnectionStatusSource | null>(
  null,
);
