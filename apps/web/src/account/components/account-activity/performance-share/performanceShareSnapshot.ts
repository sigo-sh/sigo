import type { PositionShareSnapshot } from "@sigla/perps";
import type { SpotShareSnapshot } from "@sigla/spot";

export type PerformanceShareSnapshot =
  (PositionShareSnapshot & { readonly kind: "perp" }) | SpotShareSnapshot;
