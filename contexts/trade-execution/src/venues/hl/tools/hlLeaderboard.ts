import { z } from "zod";

import {
  connectorEnvelopeShape,
  structuredText,
  TOOL_NETWORKS,
  untrustedText,
} from "@sigla/agent-tooling";
import { DecimalStringSchema } from "@sigla/shared-kernel/server";

// `hl__get_leaderboard` 契约（SIGLA-2109 / ADR-0251）：读 HL stats Leaderboard 的公开快照，按窗口 + 指标排名，
// 叠加公开交易表现的 Sigla 身份。只读、无写路径；榜单与身份都经 server 的缓存 / 隐私过滤读（bot 不另写解码、不碰 USER_DB）。
// 币种不在参数里：HL stats leaderboard 只有全站表现，没有币种维度（SIGLA-2109 已拍板不做伪币种筛选）。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/ · stats-data.hyperliquid.xyz/<Network>/leaderboard
// 数值约定同 ADR-0219 §2：十进制串、人类单位、USD 2 位 / Pct 4 位。榜单名 / 用户名是第三方文本 (c)。

const Decimal = DecimalStringSchema;

export const LEADERBOARD_WINDOWS = ["day", "week", "month", "allTime"] as const;
export type LeaderboardWindow = (typeof LEADERBOARD_WINDOWS)[number];

export const LEADERBOARD_METRICS = ["pnl", "roi", "volume"] as const;
export type LeaderboardMetric = (typeof LEADERBOARD_METRICS)[number];

export const HlLeaderboardInputSchema = z.strictObject({
  window: z
    .enum(LEADERBOARD_WINDOWS)
    .default("month")
    .describe("Look-back window for the leaderboard: day, week, month or allTime."),
  metric: z
    .enum(LEADERBOARD_METRICS)
    .default("pnl")
    .describe("Ranking metric within the window: pnl (USD), roi (ratio) or volume (USD)."),
  limit: z.int().min(1).max(20).default(5).describe("How many traders to return (1–20)."),
});
export type HlLeaderboardInput = z.output<typeof HlLeaderboardInputSchema>;

const HlTraderAvatarSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("preset"), id: z.literal("default") }),
  z.strictObject({ kind: z.literal("upload"), url: structuredText() }),
]);

const CardUserSchema = z.strictObject({
  userId: structuredText(),
  username: untrustedText(),
  displayName: untrustedText().nullable(),
  avatar: HlTraderAvatarSchema,
});

const CardRowSchema = z.strictObject({
  rank: z.int().min(1),
  address: structuredText(),
  leaderboardName: untrustedText().nullable(),
  user: CardUserSchema.nullable(),
  pnlUsd: Decimal,
  roiPct: Decimal,
  volumeUsd: Decimal,
  accountValueUsd: Decimal,
});

export const HlTradersCardSchema = z.strictObject({
  kind: z.literal("hl.traders"),
  network: z.enum(TOOL_NETWORKS),
  window: z.enum(LEADERBOARD_WINDOWS),
  metric: z.enum(LEADERBOARD_METRICS),
  rows: z.array(CardRowSchema),
});

const OutputRowSchema = z.strictObject({
  rank: z.int().min(1),
  address: structuredText(),
  leaderboardName: untrustedText().nullable(),
  user: z
    .strictObject({
      userId: structuredText(),
      username: untrustedText(),
      displayName: untrustedText().nullable(),
    })
    .nullable(),
  pnlUsd: Decimal,
  roiPct: Decimal,
  volumeUsd: Decimal,
  accountValueUsd: Decimal,
});

export const HlLeaderboardOutputSchema = z.strictObject({
  ...connectorEnvelopeShape("hl", HlTradersCardSchema),
  window: z.enum(LEADERBOARD_WINDOWS),
  metric: z.enum(LEADERBOARD_METRICS),
  rows: z.array(OutputRowSchema),
});
export type HlLeaderboardOutput = z.infer<typeof HlLeaderboardOutputSchema>;

export const HL_LEADERBOARD_CONTRACT = {
  description:
    "Read-only Hyperliquid trader leaderboard: the top traders by PnL, ROI or volume over the last day / week / month / all time. Each row has the address, leaderboard name, public Sigla identity when available, and that window's PnL / ROI / volume. Use it when the user asks who is trading best or wants to discover traders; there is no per-coin leaderboard.",
  input: HlLeaderboardInputSchema,
  output: HlLeaderboardOutputSchema,
} as const;
