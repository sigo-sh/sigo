import { z } from "zod";

import { CARD_KIND_VALUES } from "./base";

/**
 * 分享卡片（SIGLA-2145 私信 / SIGLA-2295 群）的线上形状：发送那一刻的快照。语义校验（大小上限、十进制串、strategy 引用是
 * 已发布快照）在 domain 的 `parseDmCard`，这里只描述形状。发送帧里的卡片同一形状（客户端输入，严格）。
 */

const cardBase = { snapshotAt: z.string() };

const positionPayload = {
  ...cardBase,
  coin: z.string(),
  displayName: z.string(),
  isLong: z.boolean(),
  leverage: z.number(),
  roePct: z.string().nullable(),
  entryPrice: z.string().nullable(),
  markPrice: z.string().nullable(),
};

const orderPayload = {
  ...cardBase,
  coin: z.string(),
  displayName: z.string(),
  isBuy: z.boolean(),
  directionLabel: z.string(),
  orderType: z.string(),
  size: z.string(),
  originalSize: z.string(),
  price: z.string().nullable(),
  triggerPrice: z.string().nullable(),
  isTrigger: z.boolean(),
  isTrailingStop: z.boolean(),
  reduceOnly: z.boolean(),
  closesEntirePosition: z.boolean(),
};

const strategyPayload = {
  ...cardBase,
  publishedId: z.string(),
  publishedAt: z.string(),
  title: z.string(),
  summary: z.string().nullable(),
  authorName: z.string().nullable(),
  versionNumber: z.number(),
  backtestReturnPct: z.string().nullable(),
  backtestMaxDrawdownPct: z.string().nullable(),
  backtestTrades: z.number().nullable(),
  unpublished: z.boolean(),
};

const botRunPayload = {
  ...cardBase,
  botId: z.string(),
  botName: z.string(),
  runId: z.string(),
  title: z.string(),
  status: z.string(),
  model: z.string().nullable(),
  startedAt: z.string(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  costUsd: z.string().nullable(),
};

const marketPayload = {
  ...cardBase,
  coin: z.string(),
  displayName: z.string(),
  markPrice: z.string(),
  oraclePrice: z.string(),
  change24hPct: z.string().nullable(),
  volume24hUsd: z.string().nullable(),
  openInterestUsd: z.string().nullable(),
  fundingRatePct: z.string().nullable(),
};

/** 服务端下发的卡片（宽进）。 */
export const dmCardSchema = z.object({
  kind: z.enum(CARD_KIND_VALUES),
  ref: z.string(),
  payload: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("position"), ...positionPayload }),
    z.object({ kind: z.literal("order"), ...orderPayload }),
    z.object({ kind: z.literal("strategy"), ...strategyPayload }),
    z.object({ kind: z.literal("bot_run"), ...botRunPayload }),
    z.object({ kind: z.literal("market"), ...marketPayload }),
  ]),
});

/** 客户端发出的卡片（严格：多余字段拒收）。 */
export const dmCardInputSchema = z.strictObject({
  kind: z.enum(CARD_KIND_VALUES),
  ref: z.string(),
  payload: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("position"), ...positionPayload }),
    z.strictObject({ kind: z.literal("order"), ...orderPayload }),
    // 草稿（未发布）的策略卡片也能发出来，由 domain 判成 `CARD_NOT_PUBLISHED`（不在形状层吞成 INVALID_CARD）。
    z.strictObject({
      kind: z.literal("strategy"),
      ...strategyPayload,
      publishedId: z.string().nullable(),
      publishedAt: z.string().nullable(),
    }),
    z.strictObject({ kind: z.literal("bot_run"), ...botRunPayload }),
    z.strictObject({ kind: z.literal("market"), ...marketPayload }),
  ]),
});

export const EXAMPLE_MARKET_CARD = {
  kind: "market",
  ref: "perp:BTC",
  payload: {
    kind: "market",
    snapshotAt: "2026-11-20T08:00:00.000Z",
    coin: "BTC",
    displayName: "BTC",
    markPrice: "97000.5",
    oraclePrice: "97001",
    change24hPct: "1.25",
    volume24hUsd: "1200000000",
    openInterestUsd: "800000000",
    fundingRatePct: "0.00125",
  },
} as const;
