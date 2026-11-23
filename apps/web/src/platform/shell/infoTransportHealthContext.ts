import { createContext } from "react";

import type { InfoTransportHealthSource } from "@sigla/shared-kernel";

export const InfoTransportHealthContext = createContext<InfoTransportHealthSource | null>(null);
