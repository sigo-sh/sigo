import { z } from "zod";

import type { DeepReadonly } from "@sigla/contract-kit";

/** apps/strategy 对客户端路由的版本前缀（ADR-0319 §3：bot / strategy / execution 为 `/v1/*`）。唯一例外是 `/version`。 */
export const STRATEGY_API_BASE = "/v1";

export const retryAfterSecondsSchema = z.number().int().positive();

export const accountReadBusyErrorSchema = z.object({
  error: z.literal("ACCOUNT_READ_BUSY"),
  retryAfter: retryAfterSecondsSchema,
});

export const accountReadBusyResultSchema = z.object({
  ok: z.literal(false),
  error: z.literal("account_read_busy"),
  retryAfter: retryAfterSecondsSchema,
});

// ── 封闭枚举（契约不能 import domain：与 domain 同名常量各存一份，`contractConformance.test.ts` 守两边同值）──

/** K 线周期（domain `TIMEFRAMES`）。 */
export const TIMEFRAME_VALUES = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export const timeframeSchema = z.enum(TIMEFRAME_VALUES);

/** 回测区间的相对单位（domain `LOOKBACK_UNITS`）。 */
export const LOOKBACK_UNIT_VALUES = ["days", "weeks", "months", "years"] as const;

/**
 * 运行配置（服务端出的形状：缺省值已补齐）。金额 / 费率是十进制串（铁律 3）；格式与区间由 domain 的 `RunConfigSchema` 在
 * 写入口判，这里宽进。
 */
export const runConfigSchema = z.object({
  coin: z.string(),
  interval: timeframeSchema,
  leverage: z.number(),
  initialCapital: z.string(),
  params: z.record(z.string(), z.union([z.boolean(), z.number()])),
  costs: z.object({ slippageBps: z.number(), hlFeeRate: z.string() }),
});

/**
 * 运行配置的调用方形状（写入口：缺省值可省）。只描述形状；格式、区间、杠杆上限仍由 domain 的 `RunConfigSchema` 判
 *（不过回 400 带 `detail`）。
 */
export const runConfigInputSchema = z.strictObject({
  coin: z.string(),
  interval: z.string(),
  leverage: z.number(),
  initialCapital: z.exactOptional(z.string()),
  params: z.exactOptional(z.record(z.string(), z.union([z.boolean(), z.number()]))),
  costs: z.exactOptional(
    z.strictObject({
      slippageBps: z.exactOptional(z.number()),
      hlFeeRate: z.exactOptional(z.string()),
    }),
  ),
});

/**
 * 线上形状的读模型类型：schema 解析后的形状，深只读。
 */
export type Wire<S extends z.ZodType> = DeepReadonly<z.output<S>>;
