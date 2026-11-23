import { z } from "zod";

import {
  connectorEnvelopeShape,
  structuredText,
  symbolText,
  TOOL_NETWORKS,
} from "@sigla/agent-tooling";
import { DecimalStringSchema } from "@sigla/shared-kernel/server";

import { HL_MARKET_TYPES, MarketCoinInputSchema } from "./hlMarkets";

// `hl__get_orders` 契约（spec §6.1：原挂单 tool 改名并扩到 spot / 历史 / 单查）。数值约定同 ADR-0219 §2：十进制串、
// 价格 / 数量保留 HL 原值；字段名照 HL（`oid` / `cloid` / `orderType` / `tif` / `triggerCondition`），可原样回填写 tool。
// 信任级（ADR-0220）：coin（perp ticker / spot universe name）、oid / cloid、orderType / tif / triggerCondition / status 都是
// HL 协议值 (a)；spot `base` / `quote` 是 HIP-1 token `name`，属 (b)。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint（frontendOpenOrders /
// historicalOrders / orderStatus / userTwapSliceFills）。

const Decimal = DecimalStringSchema;
const IsoTime = z.iso.datetime();

export const HL_ORDERS_LIMIT_MAX = 100;
/** 卡片里至多列的订单笔数（其余看 `totalOrders`）。 */
export const HL_ORDERS_CARD_MAX = 10;
export const HL_ORDER_STATUSES = ["open", "history"] as const;
/** 运行中 TWAP 的 HL 状态（`twapHistory` 最新一条事件）：已激活，或带触发条件、等待触发。 */
export const HL_RUNNING_TWAP_STATUSES = ["activated", "waitingForTrigger"] as const;

/** HL cloid：16 字节 hex（`0x` + 32 位）。 */
export const CloidInputSchema = z
  .string()
  .trim()
  .regex(/^0x[0-9a-fA-F]{32}$/, "cloid must be 0x followed by 32 hex characters")
  .describe("Client order id (16-byte hex) set when the order was placed.");

export const HlOrdersInputSchema = z.strictObject({
  status: z
    .enum(HL_ORDER_STATUSES)
    .default("open")
    .describe(
      "`open`: resting orders plus running TWAPs. `history`: past orders, latest status per order (most recent first; Hyperliquid keeps the last 2000 status events).",
    ),
  marketType: z.enum(HL_MARKET_TYPES).optional().describe("Omit for both perp and spot."),
  coin: MarketCoinInputSchema.optional().describe(
    'Only orders on this market. Perp ticker ("BTC") or spot base / pair / @id; without `marketType` matches both.',
  ),
  oid: z
    .int()
    .positive()
    .optional()
    .describe("Look up one order by order id (ignores `status`, `marketType` and `coin`)."),
  cloid: CloidInputSchema.optional().describe(
    "Look up one order by client order id (ignores `status`, `marketType` and `coin`). Pass `oid` or `cloid`, not both.",
  ),
  limit: z.int().min(1).max(HL_ORDERS_LIMIT_MAX).default(50),
});
export type HlOrdersInput = z.output<typeof HlOrdersInputSchema>;

const SideSchema = z.enum(["buy", "sell"]);
const MarketTypeSchema = z.enum(HL_MARKET_TYPES);

/** 市场标识：perp 的 base / quote 为 null；spot 是 HIP-1 token `name`（(b) 级，清洗不过由外壳降 (c)）。 */
const MarketIdShape = {
  marketType: MarketTypeSchema,
  coin: structuredText(),
  base: symbolText().nullable(),
  quote: symbolText().nullable(),
} as const;

export const HlOrderRowSchema = z.strictObject({
  ...MarketIdShape,
  oid: z.int().positive(),
  cloid: structuredText().nullable(),
  side: SideSchema,
  /** HL 原值（`Limit` / `Stop Market` / `Take Profit Limit` / …），trailing 等新类型照 HL 透传。 */
  orderType: structuredText(),
  /** `Gtc` / `Alo` / `Ioc` / `FrontendMarket` …；触发单通常 null。 */
  tif: structuredText().nullable(),
  /** 限价；市价触发单是 HL 设的滑点保护价，不是触发价。 */
  limitPx: Decimal,
  /** 剩余量（base，HL `sz`）。 */
  size: Decimal,
  originalSize: Decimal,
  /** 触发单的触发价；非触发单 null。 */
  triggerPx: Decimal.nullable(),
  /** HL 原值（如 `Price below 76000`）；非触发单 null。 */
  triggerCondition: structuredText().nullable(),
  reduceOnly: z.boolean(),
  isPositionTpsl: z.boolean(),
  placedAt: IsoTime,
  /** HL 订单状态原值（`open` / `filled` / `canceled` / `triggered` / `rejected` / `marginCanceled` / …）。 */
  status: structuredText(),
  statusAt: IsoTime,
  /** 挂在该单上、尚未展开成独立挂单的 TP / SL 子单（HL `children`，只 perp）。 */
  tpsl: z.array(
    z.strictObject({
      orderType: structuredText(),
      triggerCondition: structuredText(),
      triggerPx: Decimal,
      limitPx: Decimal,
      size: Decimal,
    }),
  ),
});
export type HlOrderRow = z.infer<typeof HlOrderRowSchema>;

export const HlTwapRowSchema = z.strictObject({
  ...MarketIdShape,
  twapId: z.int().min(0),
  side: SideSchema,
  /** 总量（base）。 */
  size: Decimal,
  /** 已成交量 / 均价：该 TWAP 子单成交累加（perp 均价 USDC、spot 以 quote 计价）；还没成交时均价 null。 */
  executedSize: Decimal,
  averagePx: Decimal.nullable(),
  minutes: z.int().positive(),
  randomize: z.boolean(),
  /** spot 恒 false。 */
  reduceOnly: z.boolean(),
  startedAt: IsoTime,
  /** startedAt + minutes。 */
  endsAt: IsoTime,
  status: z.enum(HL_RUNNING_TWAP_STATUSES),
});
export type HlTwapRow = z.infer<typeof HlTwapRowSchema>;

export const HlOrdersCardSchema = z.strictObject({
  kind: z.literal("hl.orders"),
  network: z.enum(TOOL_NETWORKS),
  status: z.enum(["open", "history", "lookup"]),
  orders: z
    .array(
      z.strictObject({
        ...MarketIdShape,
        oid: z.int().positive(),
        side: SideSchema,
        orderType: structuredText(),
        size: Decimal,
        px: Decimal,
        status: structuredText(),
      }),
    )
    .max(HL_ORDERS_CARD_MAX),
  totalOrders: z.int().min(0),
  twaps: z.array(
    z.strictObject({
      ...MarketIdShape,
      twapId: z.int().min(0),
      side: SideSchema,
      size: Decimal,
      executedSize: Decimal,
      minutes: z.int().positive(),
    }),
  ),
});

export const HlOrdersOutputSchema = z.strictObject({
  ...connectorEnvelopeShape("hl", HlOrdersCardSchema),
  /** `lookup` = 按 oid / cloid 单查。 */
  status: z.enum(["open", "history", "lookup"]),
  marketType: MarketTypeSchema.nullable(),
  orders: z.array(HlOrderRowSchema).max(HL_ORDERS_LIMIT_MAX),
  /** 运行中的 TWAP（只 `open`；其余 null）。 */
  twaps: z.array(HlTwapRowSchema).nullable(),
  /** 单查的回显与结果（不受 `marketType` / `coin` 收窄）；不在主 perp DEX / spot（HIP-3、outcome）的单也算没找到。 */
  lookup: z
    .strictObject({
      oid: z.int().positive().nullable(),
      cloid: structuredText().nullable(),
      found: z.boolean(),
    })
    .nullable(),
});
export type HlOrdersOutput = z.infer<typeof HlOrdersOutputSchema>;

export const HL_ORDERS_CONTRACT = {
  description:
    'The user\'s Hyperliquid orders on the bot\'s network, perp and spot: resting orders (limit, trigger / TP-SL incl. attached TP/SL legs, trailing) and running TWAPs with progress (`status: "open"`, default), past orders with their final status (`status: "history"`), or one order by `oid` / `cloid`. For fills, fees and funding payments use hl__get_trade_history (load it with tool_search).',
  input: HlOrdersInputSchema,
  output: HlOrdersOutputSchema,
} as const;
