// HL venue 读 tool 的名字（ADR-0216 `<venue>__<verb>_<noun>`，零依赖：`.` 门也发布它，壳据此认 tool part）。
export const HL_READ_TOOL_NAMES = [
  "hl__get_account",
  "hl__get_markets",
  "hl__get_market",
  "hl__get_orders",
  "hl__get_trade_history",
  "hl__get_candles",
  "hl__get_portfolio_performance",
  "hl__get_trader",
  "hl__get_leaderboard",
] as const;
export type HlReadToolName = (typeof HL_READ_TOOL_NAMES)[number];
