import type { SpotOrderTicketFields } from "@sigla/spot";
import { setOrderSizeUnit, useOrderSizeUnit, type OrderSizeUnit } from "@sigla/trade-settings";

import { useOptionalSpotOrderTicketContext } from "./SpotOrderTicketContext";

function toSpotOrderBasis(unit: OrderSizeUnit): SpotOrderTicketFields["orderBasis"] {
  return unit === "base" ? "size" : "value";
}

/** 现货计价口径选择入口；换算与偏好发布归 ticket 的偏好 port（SIGLA-968）。 */
export function useSpotOrderSizeUnit(): {
  readonly sizeUnit: OrderSizeUnit;
  readonly selectSizeUnit: (unit: OrderSizeUnit) => void;
} {
  const sizeUnit = useOrderSizeUnit();
  const ticket = useOptionalSpotOrderTicketContext()?.ticket;

  return {
    sizeUnit,
    selectSizeUnit: (unit) => {
      if (ticket === undefined) setOrderSizeUnit(unit);
      else ticket.dispatch({ type: "switchSizeBasis", basis: toSpotOrderBasis(unit) });
    },
  };
}
