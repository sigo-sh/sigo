import { z } from "zod";

import { connectorEnvelopeShape, structuredText } from "@sigla/agent-tooling";
import { ADDRESS_REGEX, DecimalStringSchema } from "@sigla/shared-kernel/server";

import { HlAccountPositionSchema } from "./hlAccount";
import { HL_PERFORMANCE_RANGES } from "./hlCards";
import {
  HL_TRADE_HISTORY_MAX_DAYS,
  HlPerpTradesRowSchema,
  PerpTotalsShape,
} from "./hlTradeHistory";

// `hl__get_trader` 契约（SIGLA-2090）：按**任意** HL 地址只读它的公开交易表现——持仓、近期成交汇总、portfolio 区间盈亏。
// 与本人账户类 tool 的区别：地址是入参（来自聊天里的「交易员地址卡」），不依赖 Sigla 资料，也不碰所有者的密钥 / 委托；只经读端口，
// 没有任何写路径。数值约定同 ADR-0219 §2。该 tool 不出卡（卡片的「点进 Portfolio」语义属于本人账户）。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-users-perpetuals-account-summary ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-a-users-portfolio

const Decimal = DecimalStringSchema;

export const HlTraderInputSchema = z.strictObject({
  address: z
    .string()
    .regex(ADDRESS_REGEX, "address must be a 0x-prefixed 40-hex-digit EVM address")
    .describe("The trader's Hyperliquid master address (0x…, 42 chars)."),
  range: z
    .enum(HL_PERFORMANCE_RANGES)
    .default("month")
    .describe("Look-back window for account value / PnL."),
  days: z
    .int()
    .min(1)
    .max(HL_TRADE_HISTORY_MAX_DAYS)
    .default(7)
    .describe("Look-back window in days for the perp trading summary."),
});
export type HlTraderInput = z.output<typeof HlTraderInputSchema>;

export const HlTraderOutputSchema = z.strictObject({
  ...connectorEnvelopeShape("hl", z.never()),
  address: structuredText(),
  /** 主 perp DEX 的全部未平仓；spot 余额与 HIP-3 DEX 不在本 tool 范围。 */
  positions: z.array(HlAccountPositionSchema),
  performance: z.strictObject({
    range: z.enum(HL_PERFORMANCE_RANGES),
    accountValueUsd: Decimal,
    /** 区间盈亏（HL `pnlHistory` 首尾差，已扣净出入金）。 */
    pnlUsd: Decimal,
    pnlChangePct: Decimal.nullable(),
    maxDrawdownPct: Decimal,
    volumeUsd: Decimal,
  }),
  trades: z.strictObject({
    days: z.int().min(1).max(HL_TRADE_HISTORY_MAX_DAYS),
    /** 窗口内成交笔数。 */
    fills: z.int().min(0),
    /**
     * HL `userFills` 至多回最近 2000 笔：高频账户 2000 笔可能连 `days` 天都盖不满。true = 只覆盖到 `coversFrom`，
     * 之前的成交没读（汇总是下界，不是窗口全量）。
     */
    partial: z.boolean(),
    coversFrom: z.iso.datetime().nullable(),
    /** Σ px × sz。 */
    volumeUsd: Decimal,
    /** Σ closedPnl（不含手续费、不含资金费）。 */
    realizedPnlUsd: Decimal,
    /** Σ fee（含 builder fee；负 = 返佣）。 */
    feesUsd: Decimal,
    /** 按成交额降序。 */
    perp: z.array(
      z.strictObject({
        coin: structuredText(),
        buys: z.int().min(0),
        sells: z.int().min(0),
        fills: z.int().min(0),
        volumeUsd: Decimal,
        realizedPnlUsd: Decimal,
        feesUsd: Decimal,
      }),
    ),
  }),
});
export type HlTraderOutput = z.infer<typeof HlTraderOutputSchema>;

export const HL_TRADER_CONTRACT = {
  description:
    "Read-only look at ANY Hyperliquid address's public trading (use it for a trader address card the user attached): open perp positions (entry, mark, notional, unrealized PnL, ROE, leverage, liquidation), account value / PnL / max drawdown / volume over `range`, and a per-coin summary of the most recent perp fills within `days` (one `userFills` read: at most the last 2000 fills, `partial` flags when that does not cover the window; no funding). Position `fundingPnlSinceOpenUsd`: positive = received, negative = paid. Cannot trade or touch anyone's account.",
  input: HlTraderInputSchema,
  output: HlTraderOutputSchema,
} as const;
