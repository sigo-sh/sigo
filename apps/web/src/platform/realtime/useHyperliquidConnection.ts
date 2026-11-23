import { useContext, useSyncExternalStore } from "react";

import type { HyperliquidConnectionStatus } from "@sigla/shared-kernel";

import { HyperliquidConnectionContext } from "./hyperliquidConnectionContext";

/** 壳内那条 HL WS 的连接态。没有 Provider（单测 / Storybook）视为 `online`，不渲染指示。 */
export function useHyperliquidConnection(): HyperliquidConnectionStatus {
  const source = useContext(HyperliquidConnectionContext);
  return useSyncExternalStore(
    source?.subscribe ?? NOOP_SUBSCRIBE,
    source?.getSnapshot ?? ONLINE,
    source?.getSnapshot ?? ONLINE,
  );
}

const NOOP_SUBSCRIBE = () => () => undefined;
const ONLINE = (): HyperliquidConnectionStatus => "online";
