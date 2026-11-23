import { z } from "zod";

import { DecimalStringSchema, safeBN } from "@sigla/shared-kernel/server";

import { TRADING_MODES, TRADING_POLICY_BOUNDS, type TradingPolicy } from "./tradingPolicy";

// 交易策略入参校验（SIGLA-1833，服务端）：形状 + 平台硬顶（`TRADING_POLICY_BOUNDS`），规范化金额去尾零、白名单大写去重。

const B = TRADING_POLICY_BOUNDS;

function usd(bounds: { readonly min: string; readonly max: string }) {
  return DecimalStringSchema.refine(
    (value) => safeBN(value).gte(bounds.min) && safeBN(value).lte(bounds.max),
    { message: `must be in [${bounds.min}, ${bounds.max}]` },
  ).transform((value) => safeBN(value).toFixed());
}

function int(bounds: { readonly min: number; readonly max: number }) {
  return z.number().int().min(bounds.min).max(bounds.max);
}

const MarketSymbolSchema = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .regex(/^[A-Za-z0-9@:/._-]+$/)
  .transform((value) => value.toUpperCase());

/** 策略的线上 / 入库形状（zod 规范化：金额去尾零、白名单大写去重）。 */
export const TradingPolicySchema = z.strictObject({
  mode: z.enum(TRADING_MODES),
  maxOrderNotionalUsd: usd(B.orderNotionalUsd),
  maxDailyNotionalUsd: usd(B.dailyNotionalUsd),
  maxDailyLossUsd: usd(B.dailyLossUsd),
  dailyActionBudget: int(B.dailyActionBudget),
  perMinuteActionLimit: int(B.perMinuteActionLimit),
  marketAllowlist: z
    .array(MarketSymbolSchema)
    .min(1)
    .max(B.allowlistSize)
    .transform((list) => [...new Set(list)])
    .nullable(),
  maxAdverseDeviationPct: usd(B.adverseDeviationPct),
  maxLeverage: int(B.leverage).nullable(),
});

export type ParseTradingPolicyResult =
  | { readonly ok: true; readonly policy: TradingPolicy }
  | { readonly ok: false; readonly field: string | null; readonly message: string };

export function parseTradingPolicy(input: unknown): ParseTradingPolicyResult {
  const parsed = TradingPolicySchema.safeParse(input);
  if (parsed.success) return { ok: true, policy: parsed.data };
  const issue = parsed.error.issues[0];
  const field = issue?.path[0];
  return {
    ok: false,
    field: typeof field === "string" ? field : null,
    message: issue?.message ?? "invalid",
  };
}
