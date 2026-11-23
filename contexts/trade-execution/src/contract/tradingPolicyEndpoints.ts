import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { API_BASE } from "./base";
import { tradingPolicyViewSchema } from "./executionViews";

const EXAMPLE_POLICY = {
  mode: "per_trade",
  maxOrderNotionalUsd: "1000",
  maxDailyNotionalUsd: "5000",
  maxDailyLossUsd: "500",
  dailyActionBudget: 50,
  perMinuteActionLimit: 5,
  marketAllowlist: null,
  maxAdverseDeviationPct: "1",
  maxLeverage: null,
} satisfies z.input<typeof tradingPolicyViewSchema>["policy"];

/**
 * apps/bot 的所有者级端点（ADR-0319 §1，SIG-228），挂在 `/v1`：Bot tab 进入判定、配额 / 用量、停用 / 恢复 / 删除、模型接入方式、
 * 云电脑、交易策略与 kill switch、聊天 WS 票据。全部要所有者会话（Bearer，传输关注点）；全局暂停时除 `/me` 与删数据外回 503
 * `PAUSED`。入参只描述形状，业务规则由 domain schema / DO 判。错误体恒 `{ error }`（个别带额外字段，见各端点）。
 */

const T = "2026-11-20T00:00:00.000Z";

/** 调用方提交的策略（全字段；区间、白名单、只在手机上调松由 DO 判）。 */
const tradingPolicyInputSchema = z.strictObject({
  mode: z.enum(["per_trade", "auto"]),
  maxOrderNotionalUsd: z.string(),
  maxDailyNotionalUsd: z.string(),
  maxDailyLossUsd: z.string(),
  dailyActionBudget: z.number(),
  perMinuteActionLimit: z.number(),
  marketAllowlist: z.array(z.string()).nullable(),
  maxAdverseDeviationPct: z.string(),
  maxLeverage: z.number().nullable(),
});

export const EXAMPLE_TRADING_POLICY_VIEW = {
  policy: EXAMPLE_POLICY,
  killSwitch: { engaged: false, changedAt: null, changedBy: null },
  updatedAt: null,
  defaults: EXAMPLE_POLICY,
  canLoosen: true,
  usage: null,
} satisfies z.input<typeof tradingPolicyViewSchema>;

/** 交易策略与 kill switch（SIGLA-1833，ADR-0218 §2 / §3）。 */
export const tradingPolicyEndpoint = defineEndpoint({
  method: "GET",
  path: `${API_BASE}/trading-policy`,
  request: z.strictObject({}),
  response: tradingPolicyViewSchema,
  errors: [],
  examples: [{ name: "defaults", request: {}, response: EXAMPLE_TRADING_POLICY_VIEW }],
});

/**
 * 收紧三端都可以；调松只在手机会话（Web / 桌面 403 `PHONE_REQUIRED`，错误体带 `loosened` = 调松了哪些维度）。策略不合规 → 422
 * `INVALID_POLICY`（带 `field` / `message`）。
 */
export const saveTradingPolicyEndpoint = defineEndpoint({
  method: "PUT",
  path: `${API_BASE}/trading-policy`,
  request: z.strictObject({ policy: tradingPolicyInputSchema }),
  response: tradingPolicyViewSchema,
  errors: ["PHONE_REQUIRED", "INVALID_POLICY"],
  examples: [
    { name: "tighten", request: { policy: EXAMPLE_POLICY }, response: EXAMPLE_TRADING_POLICY_VIEW },
  ],
});

/** 拉下 kill switch 三端都能；解除只在手机（403 `PHONE_REQUIRED`）。 */
export const killSwitchEndpoint = defineEndpoint({
  method: "POST",
  path: `${API_BASE}/trading-policy/kill-switch`,
  request: z.strictObject({ engaged: z.boolean() }),
  response: tradingPolicyViewSchema,
  errors: ["PHONE_REQUIRED"],
  examples: [
    {
      name: "engage",
      request: { engaged: true },
      response: {
        ...EXAMPLE_TRADING_POLICY_VIEW,
        killSwitch: { engaged: true, changedAt: T, changedBy: "web" },
      },
    },
  ],
});
