import type { ReactNode } from "react";

import type { InfoTransportHealthSource } from "@sigla/shared-kernel";

import { InfoTransportHealthContext } from "./infoTransportHealthContext";

interface InfoTransportHealthProviderProps {
  readonly children: ReactNode;
  readonly source: InfoTransportHealthSource;
}

export function InfoTransportHealthProvider({
  children,
  source,
}: InfoTransportHealthProviderProps) {
  return (
    <InfoTransportHealthContext.Provider value={source}>
      {children}
    </InfoTransportHealthContext.Provider>
  );
}
