import { z } from "zod";

import {
  connectorEnvelopeShape,
  structuredText,
  symbolText,
  TOOL_NETWORKS,
} from "@sigla/agent-tooling";
import { DecimalStringSchema } from "@sigla/shared-kernel/server";

import { HL_CANDLE_INTERVALS } from "./hlCards";
import { HL_MARKET_TYPES, MarketCoinInputSchema } from "./hlMarkets";

// `hl__get_candles` 契约（spec §6.1：原 K 线 tool 改名并扩到 spot、跟随 bot 网络）。数值约定同 ADR-0219 §2：OHLC 与成交量
// 保留 HL 原值（spot 价格以该 pair 的 quote 计价），区间涨跌 Pct 4 位。
// 信任级（ADR-0220）：coin（perp ticker / spot universe name）与 interval 是协议值 (a)；spot `base` / `quote` 属 (b)。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#candle-snapshot（14 档 interval；
// spot coin = `PURR/USDC` 或 `@{index}`；只留最近 5000 根）。

const Decimal = DecimalStringSchema;
const IsoTime = z.iso.datetime();

export const HL_CANDLES_LIMIT_MAX = 200;

export const HlCandlesInputSchema = z.strictObject({
  coin: MarketCoinInputSchema,
  marketType: z.enum(HL_MARKET_TYPES).default("perp").describe("Main perp DEX (default) or spot."),
  interval: z.enum(HL_CANDLE_INTERVALS),
  limit: z
    .int()
    .min(1)
    .max(HL_CANDLES_LIMIT_MAX)
    .default(100)
    .describe("Number of most recent candles (the last one may still be forming)."),
});
export type HlCandlesInput = z.output<typeof HlCandlesInputSchema>;

export const HlCandlesCardSchema = z.strictObject({
  kind: z.literal("hl.candles"),
  network: z.enum(TOOL_NETWORKS),
  marketType: z.enum(HL_MARKET_TYPES),
  coin: structuredText(),
  base: symbolText().nullable(),
  quote: symbolText().nullable(),
  interval: z.enum(HL_CANDLE_INTERVALS),
  /** 按时间升序的收盘价（HL 原值），壳画走势线用。 */
  closes: z.array(Decimal).max(HL_CANDLES_LIMIT_MAX),
  periodChangePct: Decimal.nullable(),
  periodHighPx: Decimal.nullable(),
  periodLowPx: Decimal.nullable(),
});

export const HlCandlesOutputSchema = z.strictObject({
  ...connectorEnvelopeShape("hl", HlCandlesCardSchema),
  marketType: z.enum(HL_MARKET_TYPES),
  coin: structuredText(),
  /** perp 恒 null；spot 清洗不过由外壳构建器降 (c)。 */
  base: symbolText().nullable(),
  quote: symbolText().nullable(),
  interval: z.enum(HL_CANDLE_INTERVALS),
  candles: z
    .array(
      z.strictObject({
        openTime: IsoTime,
        open: Decimal,
        high: Decimal,
        low: Decimal,
        close: Decimal,
        /** base 数量（HL 原值）。 */
        volume: Decimal,
        trades: z.int().min(0),
      }),
    )
    .max(HL_CANDLES_LIMIT_MAX),
  /** 首根开盘 → 末根收盘；无 K 线或首根开盘 ≤ 0 时 null。 */
  periodChangePct: Decimal.nullable(),
  periodHighPx: Decimal.nullable(),
  periodLowPx: Decimal.nullable(),
});
export type HlCandlesOutput = z.infer<typeof HlCandlesOutputSchema>;

export const HL_CANDLES_CONTRACT = {
  description: `OHLCV candles for one Hyperliquid perp or spot market on the bot's network (1m to 1M, at most ${HL_CANDLES_LIMIT_MAX} most recent candles), plus the period change, high and low.`,
  input: HlCandlesInputSchema,
  output: HlCandlesOutputSchema,
} as const;
