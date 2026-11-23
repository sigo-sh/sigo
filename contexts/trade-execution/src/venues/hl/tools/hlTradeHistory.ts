import { z } from "zod";

import {
  connectorEnvelopeShape,
  structuredText,
  symbolText,
  TOOL_NETWORKS,
} from "@sigla/agent-tooling";
import { DecimalStringSchema } from "@sigla/shared-kernel/server";

import { HL_MARKET_TYPES, MarketCoinInputSchema } from "./hlMarkets";

// `hl__get_trade_history` 契约（spec §6.1：原成交复盘 tool 改名并扩到 spot / 逐笔 / TWAP 子单）。数值约定同 ADR-0219 §2：
// perp 金额 USD 2 位；spot 名义额以该 pair 的 quote 计价（2 位，`quote` 即其 asset，稳定币不默认 1:1）；价格 / 数量 / 手续费保留
// HL 原值。读全部走 REST（`userFillsByTime` 续页 + `userTwapSliceFills` + `userFunding`），不用 WS 快照（只有 ~30 笔）。
// 信任级（ADR-0220）：coin / dir 为 HL 协议值 (a)；spot `base` / `quote` 与手续费币种（token `name`）属 (b)。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-fills-by-time ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#retrieve-a-users-twap-slice-fills ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-a-users-funding-history-or-non-funding-ledger-updates

const Decimal = DecimalStringSchema;
const IsoTime = z.iso.datetime();

export const HL_TRADE_HISTORY_MAX_DAYS = 30;
export const HL_TRADE_FILLS_LIMIT_MAX = 200;
/** 卡片里 perp / spot 各至多列的行数。 */
export const HL_FILLS_CARD_MAX = 10;
export const HL_TRADE_HISTORY_DETAILS = ["summary", "fills"] as const;

export const HlTradeHistoryInputSchema = z.strictObject({
  days: z
    .int()
    .min(1)
    .max(HL_TRADE_HISTORY_MAX_DAYS)
    .default(7)
    .describe("Look-back window in days."),
  marketType: z.enum(HL_MARKET_TYPES).optional().describe("Omit for both perp and spot."),
  coin: MarketCoinInputSchema.optional().describe(
    'Only this market. Perp ticker ("BTC") or spot base / pair / @id; without `marketType` matches both.',
  ),
  detail: z
    .enum(HL_TRADE_HISTORY_DETAILS)
    .default("summary")
    .describe(
      "`summary` (default): per-coin aggregates only. `fills`: also list individual fills (most recent first, up to `limit`).",
    ),
  limit: z
    .int()
    .min(1)
    .max(HL_TRADE_FILLS_LIMIT_MAX)
    .default(50)
    .describe("Max individual fills when `detail` is `fills`."),
});
export type HlTradeHistoryInput = z.output<typeof HlTradeHistoryInputSchema>;

export const PerpTotalsShape = {
  fills: z.int().min(0),
  /** Σ px × sz。 */
  volumeUsd: Decimal,
  /** Σ closedPnl（不含手续费）。 */
  realizedPnlUsd: Decimal,
  /** Σ fee（含 builder fee；负 = 返佣）。 */
  feesUsd: Decimal,
  /** 资金费收付合计：正 = 收取、负 = 支付。 */
  fundingUsd: Decimal,
  /** realized − fees + funding。 */
  netPnlUsd: Decimal,
} as const;

export const HlPerpTradesRowSchema = z.strictObject({
  coin: structuredText(),
  buys: z.int().min(0),
  sells: z.int().min(0),
  ...PerpTotalsShape,
  /** 其中来自 TWAP 子单的成交笔数。 */
  twapFills: z.int().min(0),
});

export const HlSpotTradesRowSchema = z.strictObject({
  /** HL universe name（`@107` / `PURR/USDC`）。 */
  coin: structuredText(),
  base: symbolText().nullable(),
  quote: symbolText().nullable(),
  buys: z.int().min(0),
  sells: z.int().min(0),
  fills: z.int().min(0),
  /** base 数量，HL 原值累加。 */
  boughtSize: Decimal,
  soldSize: Decimal,
  /** 以 quote 计价，2 位。 */
  boughtNotional: Decimal,
  soldNotional: Decimal,
  volume: Decimal,
  /** 按币种分开累加的手续费（现货买单常收 base token），不折算。 */
  fees: z.array(z.strictObject({ asset: symbolText(), amount: Decimal })),
  twapFills: z.int().min(0),
});

export const HlFillRowSchema = z.strictObject({
  time: IsoTime,
  marketType: z.enum(HL_MARKET_TYPES),
  coin: structuredText(),
  base: symbolText().nullable(),
  quote: symbolText().nullable(),
  side: z.enum(["buy", "sell"]),
  /** HL `dir`（`Open Long` / `Close Short` / `Buy` / …）；spot TWAP 子单（spot 读模型不带此字段）为 null。 */
  dir: structuredText().nullable(),
  px: Decimal,
  size: Decimal,
  fee: Decimal,
  feeAsset: symbolText(),
  /** perp 已实现盈亏（不含手续费，USDC）；spot 恒 null。 */
  closedPnl: Decimal.nullable(),
  /** true = taker；spot TWAP 子单（spot 读模型不带此字段）为 null。 */
  crossed: z.boolean().nullable(),
  oid: z.int().min(0),
  tid: z.int().min(0),
  /** 来自 TWAP 时的母单 id，否则 null。 */
  twapId: z.int().min(0).nullable(),
});
export type HlFillRow = z.infer<typeof HlFillRowSchema>;

export const HlFillsCardSchema = z.strictObject({
  kind: z.literal("hl.fills"),
  network: z.enum(TOOL_NETWORKS),
  days: z.int().min(1).max(HL_TRADE_HISTORY_MAX_DAYS),
  perp: z
    .array(
      z.strictObject({
        coin: structuredText(),
        fills: z.int().min(0),
        volumeUsd: Decimal,
        netPnlUsd: Decimal,
      }),
    )
    .max(HL_FILLS_CARD_MAX),
  spot: z
    .array(
      z.strictObject({
        coin: structuredText(),
        base: symbolText().nullable(),
        quote: symbolText().nullable(),
        fills: z.int().min(0),
        volume: Decimal,
      }),
    )
    .max(HL_FILLS_CARD_MAX),
  perpNetPnlUsd: Decimal.nullable(),
});

export const HlTradeHistoryOutputSchema = z.strictObject({
  ...connectorEnvelopeShape("hl", HlFillsCardSchema),
  from: IsoTime,
  to: IsoTime,
  marketType: z.enum(HL_MARKET_TYPES).nullable(),
  /** 按成交额降序；只看 spot 时为空。资金费有收付但窗口内没成交的币也出一行。 */
  perp: z.array(HlPerpTradesRowSchema),
  /** 只看 spot 时 null。 */
  perpTotals: z.strictObject(PerpTotalsShape).nullable(),
  spot: z.array(HlSpotTradesRowSchema),
  /** 只在 `detail: "fills"` 时给出（超出 `limit` 时外壳带 `truncated`）。 */
  fills: z.array(HlFillRowSchema).max(HL_TRADE_FILLS_LIMIT_MAX).nullable(),
  note: structuredText(),
});
export type HlTradeHistoryOutput = z.infer<typeof HlTradeHistoryOutputSchema>;

export const HL_TRADE_HISTORY_CONTRACT = {
  description: `The user's Hyperliquid trading on the bot's network over the last N days (max ${HL_TRADE_HISTORY_MAX_DAYS}), perp and spot, including TWAP slice fills. Per coin: fills, volume, realized PnL, fees, funding paid/received (perp, USD) or bought / sold size, notional and fees per fee token (spot, in the quote token). \`detail: "fills"\` also lists individual fills.`,
  input: HlTradeHistoryInputSchema,
  output: HlTradeHistoryOutputSchema,
} as const;
