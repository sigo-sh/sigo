import { z } from "zod";

import { connectorEnvelopeShape, TOOL_NETWORKS } from "@sigla/agent-tooling";
import { DecimalStringSchema } from "@sigla/shared-kernel/server";

import { HL_PERFORMANCE_RANGES } from "./hlCards";

// `hl__get_portfolio_performance` 契约（spec §6.1：原账户表现 tool 改名、加 `allTime`、跟随 bot 网络）。数值约定同
// ADR-0219 §2：USD 2 位 / Pct 4 位；公式与 Portfolio 页同一份（`summarizePortfolioHistory`）。全是数值与枚举，信任级 (a)。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-a-users-portfolio ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-graphs

const Decimal = DecimalStringSchema;

export const HlPerformanceInputSchema = z.strictObject({
  range: z.enum(HL_PERFORMANCE_RANGES).default("month").describe("Look-back window."),
});
export type HlPerformanceInput = z.output<typeof HlPerformanceInputSchema>;

const PerformanceShape = {
  range: z.enum(HL_PERFORMANCE_RANGES),
  accountValueUsd: Decimal,
  /** 区间盈亏（HL `pnlHistory` 首尾差，已扣净出入金）。 */
  pnlUsd: Decimal,
  /** 区间起点账户价值 ≤ 0 时不可算（典型：`allTime` 从零起步）。 */
  pnlChangePct: Decimal.nullable(),
  maxDrawdownPct: Decimal,
  volumeUsd: Decimal,
} as const;

export const HlPerformanceCardSchema = z.strictObject({
  kind: z.literal("hl.performance"),
  network: z.enum(TOOL_NETWORKS),
  ...PerformanceShape,
});

export const HlPerformanceOutputSchema = z.strictObject({
  ...connectorEnvelopeShape("hl", HlPerformanceCardSchema),
  ...PerformanceShape,
  /** 账户价值首尾差（含出入金，不等于盈亏）。 */
  accountValueChangeUsd: Decimal,
  accountValueChangePct: Decimal,
});
export type HlPerformanceOutput = z.infer<typeof HlPerformanceOutputSchema>;

export const HL_PERFORMANCE_CONTRACT = {
  description:
    "The user's Hyperliquid account performance on the bot's network over the last day / week / month / all time: account value, PnL (net of deposits and withdrawals), max drawdown and volume.",
  input: HlPerformanceInputSchema,
  output: HlPerformanceOutputSchema,
} as const;
