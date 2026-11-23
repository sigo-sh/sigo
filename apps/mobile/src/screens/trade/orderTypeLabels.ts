// 订单类型展示标签的 trade 域单点：下单表单 / 确认 / 类型设置与持仓平仓、TP/SL 共用，杜绝文案分叉。
import { useLingui } from "@lingui/react/macro";

import type { OrderTypeTab } from "@sigla/perps";

/** perps 下单面的档位清单（10 种全可选）。现货 Pro 只有 Chase / Scale / TWAP，清单住 `spot/SpotOrderTypeSheet`。 */
export const PERPS_BASIC_ORDER_TYPES: readonly OrderTypeTab[] = ["market", "limit"];
export const PERPS_PRO_ORDER_TYPES: readonly OrderTypeTab[] = [
  "stopLimit",
  "stopMarket",
  "takeLimit",
  "takeMarket",
  "scale",
  "trailingStop",
  "twap",
  "chase",
];

export function useOrderTypeLabels(): Record<OrderTypeTab, string> {
  const { t } = useLingui();
  return {
    market: t({ message: "Market", context: "order-type" }),
    limit: t`Limit`,
    stopLimit: t`Stop Limit`,
    stopMarket: t`Stop Market`,
    takeLimit: t`Take Limit`,
    takeMarket: t`Take Market`,
    scale: "Scale",
    // 平仓卡 / 确认页与类型清单共用这一句，避免文案分叉。
    trailingStop: t`Trailing Stop`,
    twap: "TWAP",
    chase: t`Chase`,
  };
}
