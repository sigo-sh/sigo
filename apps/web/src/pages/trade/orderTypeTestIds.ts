/**
 * 下单区订单类型 tab 的 testid —— 唯一真相源（SIGLA-768）。
 *
 * 组件（`OrderTypeTabs` / `SpotOrderTypeTabs`）与 E2E 共用：E2E 曾各写字面量，组件改名后
 * spec 静默漂移（`spot-type-conditional` → `spot-type-pro`）。`pro` 是「Pro▾」下拉触发器，
 * `learnMore` 是下拉末项（开「About Order Types」弹窗，不是订单类型），其余键与各 context 的
 * order type tab 一一对应。纯常量、零运行时依赖，E2E 可直接 import。
 */
import type { OrderTypeTab } from "@sigla/perps";
import type { SpotOrderTypeTab } from "@sigla/spot";

export const PERPS_ORDER_TYPE_TEST_ID = {
  market: "type-market",
  limit: "type-limit",
  pro: "type-conditional",
  chase: "type-chase",
  scale: "type-scale",
  stopLimit: "type-stop-limit",
  stopMarket: "type-stop-market",
  takeLimit: "type-take-limit",
  takeMarket: "type-take-market",
  trailingStop: "type-trailing-stop",
  twap: "type-twap",
  learnMore: "type-learn-more",
} as const satisfies Record<OrderTypeTab | "pro" | "learnMore", string>;

export const SPOT_ORDER_TYPE_TEST_ID = {
  market: "spot-type-market",
  limit: "spot-type-limit",
  pro: "spot-type-pro",
  chase: "spot-type-chase",
  scale: "spot-type-scale",
  twap: "spot-type-twap",
  learnMore: "spot-type-learn-more",
} as const satisfies Record<SpotOrderTypeTab | "pro" | "learnMore", string>;
