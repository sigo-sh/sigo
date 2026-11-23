import { z } from "zod";

import {
  connectorEnvelopeShape,
  structuredText,
  symbolText,
  TOOL_NETWORKS,
} from "@sigla/agent-tooling";
import { DecimalStringSchema } from "@sigla/shared-kernel/server";

// `hl__get_account` 契约（spec §6.1，ADR-0219 §6：原账户总览 tool 改名，形状基本不变）。数值约定同 ADR-0219 §2：
// 十进制串、人类单位、USD 2 位 / Pct 4 位、价格数量保留 HL 原值；`null` 只表示读不到或不适用。
// 信任级（ADR-0220）：perp `coin` 是主 DEX 协议标识 (a)；spot `coin` 是 HIP-1 token `name`，属 (b)；地址 (a)。

const Decimal = DecimalStringSchema;

export const HlAccountCardSchema = z.strictObject({
  kind: z.literal("hl.account"),
  network: z.enum(TOOL_NETWORKS),
  equityUsd: Decimal.nullable(),
  unrealizedPnlUsd: Decimal.nullable(),
  withdrawableUsd: Decimal,
  positions: z.array(
    z.strictObject({
      coin: structuredText(),
      side: z.enum(["long", "short"]),
      size: Decimal,
      unrealizedPnlUsd: Decimal.nullable(),
      roePct: Decimal.nullable(),
    }),
  ),
});
export const HlAccountInputSchema = z.strictObject({});

export const HlAccountPositionSchema = z.strictObject({
  coin: structuredText(),
  side: z.enum(["long", "short"]),
  /** |szi|，HL 原值。 */
  size: Decimal,
  entryPx: Decimal,
  markPx: Decimal.nullable(),
  notionalUsd: Decimal.nullable(),
  unrealizedPnlUsd: Decimal.nullable(),
  roePct: Decimal.nullable(),
  leverage: z.int().positive(),
  marginMode: z.enum(["cross", "isolated"]),
  marginUsedUsd: Decimal,
  liquidationPx: Decimal.nullable(),
  /** |mark − liq| ÷ mark；HL 未给强平价（当前不会被强平）或缺 mark 时 null。 */
  liqDistancePct: Decimal.nullable(),
  /**
   * 开仓以来资金费盈亏，用户视角（与 `unrealizedPnlUsd` 同向）：正 = 已收、负 = 已付。
   * 值 = −HL `cumFunding.sinceOpen`（HL 原值正 = 已付，testnet 实测见 SIGLA-2091）；与 App 持仓表 Funding 列同号。
   * 模型看不到 output schema 的注释，符号约定须同时写进 `HL_ACCOUNT_CONTRACT.description`。
   */
  fundingPnlSinceOpenUsd: Decimal,
});
export type HlAccountPosition = z.infer<typeof HlAccountPositionSchema>;

export const HlAccountOutputSchema = z.strictObject({
  ...connectorEnvelopeShape("hl", HlAccountCardSchema),
  address: structuredText(),
  /** HL `userAbstraction` 原值。 */
  accountMode: z.enum([
    "unifiedAccount",
    "portfolioMargin",
    "disabled",
    "default",
    "dexAbstraction",
  ]),
  /** App 账户卡的 Trading Equity；缺估值时 null。 */
  equityUsd: Decimal.nullable(),
  /** App 账户卡的保证金率（按账户模式取 unified / portfolio margin / cross 比率）。 */
  marginRatioPct: Decimal.nullable(),
  withdrawableUsd: Decimal,
  /** 主 perp DEX 已占用保证金合计（HL `clearinghouseState.marginSummary.totalMarginUsed`，逐仓 + 全仓）。 */
  marginUsedUsd: Decimal,
  unrealizedPnlUsd: Decimal.nullable(),
  positions: z.array(HlAccountPositionSchema),
  spotBalances: z.array(
    z.strictObject({
      /** HIP-1 token `name`（ADR-0220 (b)）。 */
      coin: symbolText(),
      /** token 下标（HL 原生 ID）。 */
      token: z.int().min(0),
      total: Decimal,
      hold: Decimal,
      /** 按 HL spot 报价折 USDC；读不到价格 null（稳定币不默认 1:1）。 */
      valueUsd: Decimal.nullable(),
    }),
  ),
});
export type HlAccountOutput = z.infer<typeof HlAccountOutputSchema>;

export const HL_ACCOUNT_CONTRACT = {
  description:
    "The user's Hyperliquid account on the bot's network: equity, account mode, margin ratio, withdrawable, every open perp position (entry, mark, notional, unrealized PnL, ROE, leverage, liquidation price and distance) and spot balances. `fundingPnlSinceOpenUsd`: positive = received, negative = paid.",
  input: HlAccountInputSchema,
  output: HlAccountOutputSchema,
} as const;
