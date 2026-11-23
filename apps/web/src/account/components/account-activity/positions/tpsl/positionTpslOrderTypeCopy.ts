import type { PositionTpslOrderType } from "@sigla/perps";

export const POSITION_TPSL_ORDER_TYPE_LABEL: Record<PositionTpslOrderType, string> = {
  market: "Market",
  limit: "Limit",
};

export const POSITION_TPSL_ORDER_TYPE_HELP: Record<PositionTpslOrderType, string> = {
  market:
    "Closes at market price once the trigger is hit — fills more easily, but may incur slippage.",
  limit:
    "Closes at your set limit price once the trigger is hit — execution price is controlled, but may not fill.",
};
