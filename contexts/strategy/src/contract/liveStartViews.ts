import { z } from "zod";

import { retryAfterSecondsSchema, runConfigSchema } from "./base";
import { deploymentSchema } from "./deploymentViews";
import { backtestRecordSchema } from "./strategyViews";

export const liveStartCheckSchema = z.object({
  code: z.enum([
    "backtested",
    "approval_auto",
    "delegation_active",
    "bots_running",
    "coin_flat",
    "coin_free",
    "balance",
    "order_limit",
    "leverage_limit",
    "daily_limit",
    "deployment_slots",
  ]),
  status: z.enum(["pass", "fail", "warn"]),
  capital: z.boolean(),
});

export const liveStartReasonSchema = z.object({
  code: z.enum([
    "delegation_expiring",
    "kill_switch",
    "leverage_exceeds_market",
    "live_disabled",
    "phone_only",
    "quota_exceeded",
    "deployment_not_found",
    "source_not_paper",
    "version_not_found",
    "run_config_not_found",
    "backtest_required",
    "bot_unavailable",
    "network_mismatch",
    "approval_not_auto",
    "delegation_inactive",
    "master_address_missing",
    "position_exists",
    "open_orders_exist",
    "live_deployment_exists",
    "order_notional_exceeded",
    "leverage_exceeded",
    "insufficient_usdc",
    "account_unavailable",
    "drawdown_required",
    "drawdown_out_of_range",
    "no_market_data",
    "unknown_market",
    "script_failed",
    "set_leverage_failed",
    "storage_failed",
  ]),
  message: z.string(),
  archiveStale: z.exactOptional(z.literal(true)),
  retryAfter: z.exactOptional(retryAfterSecondsSchema),
});

export const liveStartReportSchema = z.object({
  subject: z.object({
    scriptId: z.string(),
    scriptName: z.string(),
    versionId: z.string(),
    versionNumber: z.number(),
    versionCreatedAt: z.number(),
    runConfigId: z.string(),
    fromDeploymentId: z.string().nullable(),
    config: runConfigSchema,
    maxDrawdownPct: z.string(),
  }),
  checks: z.array(liveStartCheckSchema),
  problems: z.array(liveStartReasonSchema),
  blocked: z.boolean(),
  failing: z.object({ blocking: z.number(), capital: z.number() }),
  facts: z.object({
    backtest: backtestRecordSchema.nullable(),
    backtestSample: z
      .object({ days: z.number(), tradeCount: z.number(), small: z.boolean() })
      .nullable(),
    bot: z
      .object({
        approvalMode: z.enum(["per_trade", "auto"]),
        delegation: z.object({
          status: z.enum(["active", "inactive", "rotating"]),
          validUntil: z.number().nullable(),
        }),
        killSwitch: z.boolean(),
        maxOrderNotionalUsd: z.string(),
        maxDailyNotionalUsd: z.string(),
        maxLeverage: z.number().nullable(),
      })
      .nullable(),
    account: z
      .object({
        masterAddress: z.string(),
        network: z.enum(["mainnet", "testnet"]),
        position: z.string(),
        openOrders: z.number(),
        availableUsdc: z.string(),
      })
      .nullable(),
    orderNotional: z.string(),
    roundTripNotional: z.string(),
    liveOnCoin: z
      .object({
        deploymentId: z.string(),
        scriptId: z.string(),
        scriptName: z.string(),
        versionNumber: z.number(),
      })
      .nullable(),
    deployments: z.object({ active: z.number(), limit: z.number() }),
  }),
});

export const liveStartWarningSchema = z.object({
  code: z.literal("daily_notional_low"),
  message: z.string(),
});

export const startLiveDeploymentResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    deployment: deploymentSchema,
    warnings: z.array(liveStartWarningSchema),
  }),
  z.object({
    ok: z.literal(false),
    error: z.enum([
      "delegation_expiring",
      "kill_switch",
      "leverage_exceeds_market",
      "live_disabled",
      "phone_only",
      "quota_exceeded",
      "deployment_not_found",
      "source_not_paper",
      "version_not_found",
      "run_config_not_found",
      "backtest_required",
      "bot_unavailable",
      "network_mismatch",
      "approval_not_auto",
      "delegation_inactive",
      "master_address_missing",
      "position_exists",
      "open_orders_exist",
      "live_deployment_exists",
      "order_notional_exceeded",
      "leverage_exceeded",
      "insufficient_usdc",
      "account_unavailable",
      "drawdown_required",
      "drawdown_out_of_range",
      "no_market_data",
      "unknown_market",
      "script_failed",
      "set_leverage_failed",
      "storage_failed",
    ]),
    reasons: z.array(liveStartReasonSchema),
    warnings: z.array(liveStartWarningSchema),
  }),
]);
