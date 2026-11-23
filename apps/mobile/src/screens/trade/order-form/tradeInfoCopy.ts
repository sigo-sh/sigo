import { msg } from "@lingui/core/macro";

export const SLIPPAGE_INFO = msg`Average execution price compared to mid price based on current order book`;

export const LIQUIDATION_ABSENT_INFO = msg`Position risk is low, so there is no liquidation price for the time being. Note that increasing the position or reducing the margin will increase the risk.`;
