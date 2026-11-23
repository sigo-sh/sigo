import { z } from "zod";

import {
  connectorEnvelopeShape,
  structuredText,
  symbolText,
  TOOL_NETWORKS,
} from "@sigla/agent-tooling";
import { DecimalStringSchema } from "@sigla/shared-kernel/server";

// `hl__get_markets` / `hl__get_market` 契约（spec §6.1：原行情总览 / 单币详情 tool 改名并扩到 spot）。
// 数值约定同 ADR-0219 §2：十进制串、价格 / 数量保留 HL 原值、USD 2 位 / Pct 4 位；spot 的价格与金额以该 pair 的 quote
// token 计价（`quote` 字段即其 asset，稳定币不默认 1:1）。`null` 只表示读不到或不适用。
// 信任级（ADR-0220）：perp `coin` 与 spot `coin`（universe name `@N` / `PURR/USDC`）是协议标识 (a)；spot `base` / `quote`
// 是 HIP-1 token `name`，属 (b)，清洗不过由外壳构建器降 (c) 并污染。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#l2-book-snapshot

const Decimal = DecimalStringSchema;

export const HL_MARKETS_LIMIT_MAX = 20;
/** HL `l2Book` 每侧至多 20 档（info endpoint「L2 book snapshot」：Returns at most 20 levels per side）。 */
export const HL_BOOK_LEVELS_MAX = 20;
/** HL `l2Book.nSigFigs` 合法值（缺省 / null = full precision）。 */
export const HL_BOOK_SIG_FIGS = [2, 3, 4, 5] as const;
export type HlBookSigFigs = (typeof HL_BOOK_SIG_FIGS)[number];

export const HL_MARKET_TYPES = ["perp", "spot"] as const;
export type HlMarketType = (typeof HL_MARKET_TYPES)[number];
export const HL_MARKET_SORTS = ["volume", "openInterest", "gainers", "losers"] as const;
export type HlMarketSort = (typeof HL_MARKET_SORTS)[number];

// —— 输入 ——

const MarketTypeInputSchema = z
  .enum(HL_MARKET_TYPES)
  .default("perp")
  .describe("Main perp DEX (default) or spot.");

export const MarketCoinInputSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .describe(
    'Perp: ticker, e.g. "BTC", "kPEPE" (no "-PERP" suffix). Spot: base token ("HYPE", prefers the USDC pair), pair ("HYPE/USDC") or the Hyperliquid spot id ("@107") from a previous result.',
  );

export const HlMarketsInputSchema = z.strictObject({
  marketType: MarketTypeInputSchema,
  coins: z
    .array(MarketCoinInputSchema)
    .min(1)
    .max(HL_MARKETS_LIMIT_MAX)
    .optional()
    .describe("Specific markets to read. Omit to get the top markets by `sortBy`."),
  sortBy: z
    .enum(HL_MARKET_SORTS)
    .default("volume")
    .describe(
      "Ranking for the top-N list (ignored when `coins` is given). `openInterest` is perp only.",
    ),
  limit: z.int().min(1).max(HL_MARKETS_LIMIT_MAX).default(10),
});
export type HlMarketsInput = z.output<typeof HlMarketsInputSchema>;

export const HlMarketInputSchema = z.strictObject({
  coin: MarketCoinInputSchema,
  marketType: MarketTypeInputSchema,
  bookDepth: z
    .strictObject({
      levels: z.int().min(1).max(HL_BOOK_LEVELS_MAX).default(10).describe("Levels per side."),
      nSigFigs: z
        .literal(HL_BOOK_SIG_FIGS)
        .optional()
        .describe(
          "Aggregate price levels to this many significant figures; omit for full precision.",
        ),
    })
    .optional()
    .describe(
      "Include the order book levels. Omit when only the best bid / ask and spread are needed.",
    ),
});
export type HlMarketInput = z.output<typeof HlMarketInputSchema>;

// —— 输出 ——

export const HlPerpMarketRowSchema = z.strictObject({
  marketType: z.literal("perp"),
  coin: structuredText(),
  markPx: Decimal,
  oraclePx: Decimal,
  midPx: Decimal.nullable(),
  prevDayPx: Decimal,
  /** Mark vs prevDayPx；prevDayPx 不可用时 null。 */
  change24hPct: Decimal.nullable(),
  volume24hUsd: Decimal,
  /** 未平仓量（base coin，HL 原值）。 */
  openInterest: Decimal,
  openInterestUsd: Decimal,
  fundingHourlyPct: Decimal,
  fundingAprPct: Decimal,
  premiumPct: Decimal.nullable(),
});
export type HlPerpMarketRow = z.infer<typeof HlPerpMarketRowSchema>;

export const HlSpotMarketRowSchema = z.strictObject({
  marketType: z.literal("spot"),
  /** HL universe name（`@107` / `PURR/USDC`），可原样回填 spot 读写 tool。 */
  coin: structuredText(),
  /** base / quote token 的 HIP-1 `name`（ADR-0220 (b)）。 */
  base: symbolText(),
  quote: symbolText(),
  /** 以下价格 / 金额均以 `quote` 计价。 */
  markPx: Decimal,
  midPx: Decimal.nullable(),
  prevDayPx: Decimal,
  change24hPct: Decimal.nullable(),
  /** 24h 名义成交额（quote，HL 原值）。 */
  volume24h: Decimal,
  /** 流通量（base token，HL 原值）。 */
  circulatingSupply: Decimal,
  /** markPx × 流通量（quote，2 位）。 */
  marketCap: Decimal,
});
export type HlSpotMarketRow = z.infer<typeof HlSpotMarketRowSchema>;

const MarketRowSchema = z.discriminatedUnion("marketType", [
  HlPerpMarketRowSchema,
  HlSpotMarketRowSchema,
]);

const CardMarketTypeSchema = z.enum(HL_MARKET_TYPES);

/** 卡片里的市场条目：perp 的 base / quote 为 null；spot 的 base / quote 清洗不过时为 null（壳退回显示 coin）。 */
const CardMarketShape = {
  coin: structuredText(),
  base: symbolText().nullable(),
  quote: symbolText().nullable(),
  markPx: Decimal,
  change24hPct: Decimal.nullable(),
} as const;

export const HlMarketsCardSchema = z.strictObject({
  kind: z.literal("hl.markets"),
  network: z.enum(TOOL_NETWORKS),
  marketType: CardMarketTypeSchema,
  markets: z.array(z.strictObject(CardMarketShape)),
});

export const HlMarketCardSchema = z.strictObject({
  kind: z.literal("hl.market"),
  network: z.enum(TOOL_NETWORKS),
  marketType: CardMarketTypeSchema,
  ...CardMarketShape,
  /** spot 恒 null。 */
  fundingHourlyPct: Decimal.nullable(),
  spreadPct: Decimal.nullable(),
});

export const HlMarketsOutputSchema = z.strictObject({
  ...connectorEnvelopeShape("hl", HlMarketsCardSchema),
  marketType: CardMarketTypeSchema,
  sortBy: z.enum(HL_MARKET_SORTS).nullable(),
  markets: z.array(MarketRowSchema).max(HL_MARKETS_LIMIT_MAX),
  /** 请求了但在该 marketType 上找不到（或 spot base 有多个 quote、无 USDC pair 而歧义）的输入，原样回显。 */
  unknownCoins: z.array(structuredText()),
});
export type HlMarketsOutput = z.infer<typeof HlMarketsOutputSchema>;

const FundingWindowSchema = z.strictObject({
  samples: z.int().min(0),
  averageHourlyPct: Decimal,
  averageAprPct: Decimal,
  minHourlyPct: Decimal,
  maxHourlyPct: Decimal,
  /** 区间累计（持有 1 单位名义价值累计付 / 收的费率）。 */
  cumulativePct: Decimal,
});

const BookLevelSchema = z.strictObject({ px: Decimal, sz: Decimal });

/** 买卖两侧的一对值，HL 数组下标 `[0] = buy`、`[1] = sell`。 */
const BuySellSchema = z.strictObject({ buy: Decimal, sell: Decimal });

export const HlMarketOutputSchema = z.strictObject({
  ...connectorEnvelopeShape("hl", HlMarketCardSchema),
  market: MarketRowSchema,
  /** spot 无资金费：null。 */
  funding24h: FundingWindowSchema.nullable(),
  funding7d: FundingWindowSchema.nullable(),
  /** full precision 的真实 BBO 与价差；任一侧空盘口时 null。 */
  book: z
    .strictObject({
      bestBidPx: Decimal,
      bestAskPx: Decimal,
      spreadPx: Decimal,
      spreadPct: Decimal,
    })
    .nullable(),
  /** 只在入参带 `bookDepth` 时给出；`nSigFigs: null` = full precision。档位 px / sz 为 HL 原值（sz 是 base 数量）。 */
  bookDepth: z
    .strictObject({
      nSigFigs: z.literal(HL_BOOK_SIG_FIGS).nullable(),
      bids: z.array(BookLevelSchema).max(HL_BOOK_LEVELS_MAX),
      asks: z.array(BookLevelSchema).max(HL_BOOK_LEVELS_MAX),
    })
    .nullable(),
  /**
   * 所有者在该 perp 市场上的设置与额度（HL `activeAssetData`，仅 perp；spot null）。字段名照 HL：`maxTradeSzs` 是 base
   * 数量（按 mark 算）、`availableToTrade` 是 USDC，均为 HL 原值、按买 / 卖方向各一份（减仓侧含现有仓释放的保证金）。
   */
  you: z
    .strictObject({
      leverage: z.int().positive(),
      marginMode: z.enum(["cross", "isolated"]),
      maxTradeSzs: BuySellSchema,
      availableToTrade: BuySellSchema,
    })
    .nullable(),
});
export type HlMarketOutput = z.infer<typeof HlMarketOutputSchema>;

export const HL_MARKETS_CONTRACT = {
  description:
    'Live Hyperliquid market stats on the bot\'s network for given markets or the top-N by volume / open interest / 24h change. Perp (default): mark, oracle, 24h change and volume, open interest, hourly + annualized funding, premium. Spot (`marketType: "spot"`): mark, 24h change and volume, supply and market cap in the quote token.',
  input: HlMarketsInputSchema,
  output: HlMarketsOutputSchema,
} as const;

export const HL_MARKET_CONTRACT = {
  description:
    "One Hyperliquid perp or spot market in depth on the bot's network: everything in hl__get_markets plus best bid / ask and spread, optional order book levels (`bookDepth`), 24h / 7d funding stats (perp only) and the user's leverage, margin mode, max trade size and available-to-trade per side (perp only).",
  input: HlMarketInputSchema,
  output: HlMarketOutputSchema,
} as const;
