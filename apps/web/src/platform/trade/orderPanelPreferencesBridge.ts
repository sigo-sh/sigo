import { bindOutcomeOrderTicketPreferences } from "@sigla/outcome";
import { bindPerpsOrderTicketPreferences, type OrderTypeTab } from "@sigla/perps";
import { bindSpotOrderTicketPreferences, type SpotOrderTypeTab } from "@sigla/spot";
import {
  orderPanelPreferencesSnapshot,
  setOrderPanelPreferences,
  subscribeOrderPanelPreferences,
  type OrderTypePreference,
} from "@sigla/trade-settings";

const PERPS_DEFAULT_ORDER_TYPE: OrderTypeTab = "limit";
const SPOT_DEFAULT_ORDER_TYPE: SpotOrderTypeTab = "market";

function isSpotOrderType(orderType: OrderTypePreference): orderType is SpotOrderTypeTab {
  return (
    orderType === "limit" ||
    orderType === "market" ||
    orderType === "scale" ||
    orderType === "twap" ||
    orderType === "chase"
  );
}

function resolvePerpsOrderType(orderType: OrderTypePreference | null): OrderTypeTab {
  return orderType ?? PERPS_DEFAULT_ORDER_TYPE;
}

function resolveSpotOrderType(orderType: OrderTypePreference | null): SpotOrderTypeTab {
  return orderType !== null && isSpotOrderType(orderType) ? orderType : SPOT_DEFAULT_ORDER_TYPE;
}

/**
 * web 的下单偏好 adapter：把 `@sigla/trade-settings` 持久化接到三个 ticket（perps / spot / outcome）的偏好 port。
 *
 * 恢复、换算、互斥与「被拒不回写」都归 ticket；adapter 只做字段映射。unsupported 订单类型仅在
 * 当前 surface 回退，回退值不反写持久化偏好（ticket 只发布真正变化的字段）。
 */
export function startOrderPanelPreferencesBridge(): () => void {
  const stopPerps = bindPerpsOrderTicketPreferences({
    read: () => {
      const preferences = orderPanelPreferencesSnapshot();
      return {
        orderType: resolvePerpsOrderType(preferences.orderType),
        timeInForce: preferences.tif,
        reduceOnly: preferences.reduceOnly,
        sizeUnit: preferences.orderSizeUnit,
        attachedTpslEnabled: preferences.attachedTpslEnabled,
        twapAdvancedEnabled: preferences.twapAdvancedEnabled,
        tpslAmountUnit: preferences.attachedTpslAmountUnit,
      };
    },
    write: (patch) => {
      setOrderPanelPreferences({
        ...(patch.orderType !== undefined ? { orderType: patch.orderType } : {}),
        ...(patch.timeInForce !== undefined ? { tif: patch.timeInForce } : {}),
        ...(patch.reduceOnly !== undefined ? { reduceOnly: patch.reduceOnly } : {}),
        ...(patch.sizeUnit !== undefined ? { orderSizeUnit: patch.sizeUnit } : {}),
        ...(patch.attachedTpslEnabled !== undefined
          ? { attachedTpslEnabled: patch.attachedTpslEnabled }
          : {}),
        ...(patch.twapAdvancedEnabled !== undefined
          ? { twapAdvancedEnabled: patch.twapAdvancedEnabled }
          : {}),
        ...(patch.tpslAmountUnit !== undefined
          ? { attachedTpslAmountUnit: patch.tpslAmountUnit }
          : {}),
      });
    },
    subscribe: subscribeOrderPanelPreferences,
  });
  const stopSpot = bindSpotOrderTicketPreferences({
    read: () => {
      const preferences = orderPanelPreferencesSnapshot();
      return {
        orderType: resolveSpotOrderType(preferences.orderType),
        timeInForce: preferences.tif,
        sizeUnit: preferences.orderSizeUnit,
      };
    },
    write: (patch) => {
      setOrderPanelPreferences({
        ...(patch.orderType !== undefined ? { orderType: patch.orderType } : {}),
        ...(patch.timeInForce !== undefined ? { tif: patch.timeInForce } : {}),
        ...(patch.sizeUnit !== undefined ? { orderSizeUnit: patch.sizeUnit } : {}),
      });
    },
    subscribe: subscribeOrderPanelPreferences,
  });

  const stopOutcome = bindOutcomeOrderTicketPreferences({
    read: () => ({ timeInForce: orderPanelPreferencesSnapshot().tif }),
    write: (patch) => {
      if (patch.timeInForce !== undefined) setOrderPanelPreferences({ tif: patch.timeInForce });
    },
    subscribe: subscribeOrderPanelPreferences,
  });

  return () => {
    stopOutcome();
    stopSpot();
    stopPerps();
  };
}
