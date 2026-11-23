import { useAccountContext } from "@sigla/account";

import type { HyperliquidAuthValue } from "./types";

export function useHyperliquidAuth(): HyperliquidAuthValue {
  return useAccountContext();
}
