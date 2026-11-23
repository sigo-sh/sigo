import { useContext, useSyncExternalStore } from "react";

import type { InfoTransportHealth } from "@sigla/shared-kernel";

import { InfoTransportHealthContext } from "./infoTransportHealthContext";

export function useInfoTransportHealth(): InfoTransportHealth {
  const source = useContext(InfoTransportHealthContext);
  if (!source) {
    throw new Error("useInfoTransportHealth must be used within InfoTransportHealthProvider");
  }
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot);
}
