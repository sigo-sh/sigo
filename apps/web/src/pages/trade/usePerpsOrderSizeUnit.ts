import type { OrderBasis } from "@sigla/perps";
import { setOrderSizeUnit, useOrderSizeUnit, type OrderSizeUnit } from "@sigla/trade-settings";

import { useOptionalPerpsOrderTicketContext } from "./PerpsOrderTicketContext";

function toOrderBasis(unit: OrderSizeUnit): OrderBasis {
  return unit === "base" ? "size" : "value";
}

/**
 * 计价口径的选择入口（盘口单位切换 + 数量框档位）。换算、偏好发布、`margin` 不进偏好、
 * 被拒不写偏好全归 ticket 的偏好 port（SIGLA-968）；本 hook 只发 intent。
 * 无 ticket 挂载时（盘口独立出现）直接写偏好，下次 ticket 接上时经 port 恢复。
 */
export function usePerpsOrderSizeUnit(): {
  readonly sizeUnit: OrderSizeUnit;
  readonly selectSizeUnit: (unit: OrderSizeUnit) => void;
  readonly selectOrderBasis: (basis: OrderBasis) => void;
} {
  const sizeUnit = useOrderSizeUnit();
  const controller = useOptionalPerpsOrderTicketContext();

  const selectOrderBasis = (basis: OrderBasis): void => {
    controller?.ticket.dispatch({ type: "switchSizeBasis", basis });
  };

  return {
    sizeUnit,
    selectSizeUnit: (unit) => {
      if (controller === null) setOrderSizeUnit(unit);
      else selectOrderBasis(toOrderBasis(unit));
    },
    selectOrderBasis,
  };
}
