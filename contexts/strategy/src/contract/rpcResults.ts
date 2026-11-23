import { z } from "zod";

import { runConfigSchema } from "./base";
import {
  customObservationIssueSchema,
  scriptIssueSchema,
  structuredDefinitionSchema,
  structuredIssueSchema,
} from "./definitionViews";
import { deploymentAccountSchema, deploymentSchema } from "./deploymentViews";
import { liveStartReasonSchema, liveStartWarningSchema } from "./liveStartViews";
import {
  customObservationDetailSchema,
  deploymentSummarySchema,
  observationUpdateSchema,
} from "./overviewViews";
import {
  backtestErrorSchema,
  backtestRecordSchema,
  equityPointSchema,
  paramDeclarationSchema,
  storedRunConfigSchema,
  strategyScriptSchema,
  strategyVersionSchema,
  strategyVersionSummarySchema,
} from "./strategyViews";

export const invalidRequestSchema = z.object({
  ok: z.literal(false),
  error: z.literal("invalid_request"),
  message: z.string(),
});

export const strategyOverviewResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    overview: z.object({
      script: strategyScriptSchema,
      versions: z.array(strategyVersionSummarySchema),
      version: z
        .object({
          number: z.number(),
          id: z.string(),
          params: z.array(paramDeclarationSchema),
          source: z.string(),
          definition: z.exactOptional(structuredDefinitionSchema),
          scriptId: z.string(),
          createdAt: z.number(),
          dslVersion: z.number(),
          origin: z.discriminatedUnion("kind", [
            z.object({
              kind: z.literal("official_template"),
              templateId: z.string(),
            }),
            z.object({ kind: z.literal("user") }),
          ]),
          provenance: z
            .discriminatedUnion("kind", [
              z.object({
                kind: z.literal("bot"),
                botId: z.string(),
                threadId: z.string().nullable(),
              }),
              z.object({ kind: z.literal("user") }),
            ])
            .nullable(),
        })
        .nullable(),
      runConfigs: z.array(storedRunConfigSchema),
      recentBacktests: z.array(backtestRecordSchema),
      deployments: z.array(deploymentSummarySchema),
      liveDeployments: z.array(deploymentSummarySchema),
    }),
  }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["version_not_found", "script_not_found"]),
  }),
]);

export const saveScriptVersionResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    script: strategyScriptSchema,
    version: strategyVersionSchema,
  }),
  z.object({ ok: z.literal(false), error: z.literal("script_not_found") }),
  z.object({
    ok: z.literal(false),
    error: z.literal("unknown_market"),
    coin: z.string(),
  }),
  z.object({
    ok: z.literal(false),
    error: z.literal("invalid_definition"),
    issues: z.array(structuredIssueSchema),
  }),
  z.object({
    ok: z.literal(false),
    error: z.literal("invalid_script"),
    issues: z.array(scriptIssueSchema),
  }),
]);

export const scriptBacktestResultSchema = z.union([
  z.object({
    ok: z.literal(false),
    error: z.literal("unknown_market"),
    coin: z.string(),
  }),
  z.object({
    ok: z.literal(true),
    backtest: backtestRecordSchema,
    reused: z.boolean(),
    script: strategyScriptSchema,
    version: strategyVersionSummarySchema,
    equity: z.array(equityPointSchema),
  }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["version_not_found", "unknown_market"]),
  }),
  z.object({
    ok: z.literal(false),
    error: z.literal("quota_exceeded"),
    resetsAt: z.number(),
  }),
]);

export const customObservationResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), observation: customObservationDetailSchema }),
  z.object({ ok: z.literal(false), error: z.literal("observation_not_found") }),
]);

export const saveCustomObservationResultSchema = z.union([
  z.object({ ok: z.literal(true), observation: customObservationDetailSchema }),
  z.object({ ok: z.literal(false), error: z.literal("observation_not_found") }),
  z.object({
    ok: z.literal(false),
    error: z.literal("revision_conflict"),
    latestRevision: z.number(),
  }),
  z.object({
    ok: z.literal(false),
    error: z.literal("invalid_observation"),
    issues: z.array(customObservationIssueSchema),
  }),
]);

export const updateObservationsResultSchema = z.union([
  z.object({
    ok: z.literal(false),
    error: z.literal("unknown_market"),
    coin: z.string(),
  }),
  z.object({
    ok: z.literal(false),
    error: z.literal("invalid_definition"),
    issues: z.array(structuredIssueSchema),
  }),
  z.object({
    ok: z.literal(false),
    error: z.literal("invalid_script"),
    issues: z.array(scriptIssueSchema),
  }),
  z.object({
    ok: z.literal(true),
    script: strategyScriptSchema,
    version: strategyVersionSchema,
    updates: z.array(observationUpdateSchema),
  }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["script_not_found", "up_to_date"]),
  }),
]);

export const checkDeploymentResultSchema = z.union([
  z.object({
    ok: z.literal(false),
    error: z.literal("unknown_market"),
    coin: z.string(),
    archiveUnavailable: z.exactOptional(z.literal(true)),
  }),
  z.object({
    ok: z.literal(true),
    script: strategyScriptSchema,
    version: strategyVersionSummarySchema,
    config: runConfigSchema,
  }),
  z.object({
    ok: z.literal(false),
    error: z.enum([
      "leverage_exceeds_market",
      "quota_exceeded",
      "version_not_found",
      "unknown_market",
    ]),
  }),
]);

export const deploymentPreviewResultSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    preview: z.object({
      deployment: deploymentSchema,
      script: strategyScriptSchema,
      version: strategyVersionSummarySchema,
      targetVersion: strategyVersionSummarySchema.nullable(),
      account: deploymentAccountSchema,
    }),
  }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["deployment_not_found", "version_not_found"]),
  }),
]);

export const startDeploymentResultSchema = z.union([
  z.object({
    ok: z.literal(false),
    error: z.literal("unknown_market"),
    coin: z.string(),
  }),
  z.object({ ok: z.literal(true), deployment: deploymentSchema }),
  z.object({
    ok: z.literal(false),
    error: z.enum([
      "leverage_exceeds_market",
      "quota_exceeded",
      "version_not_found",
      "no_market_data",
      "unknown_market",
    ]),
  }),
  z.object({
    ok: z.literal(false),
    error: z.literal("script_failed"),
    failure: backtestErrorSchema,
  }),
]);

export const deploymentActionResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), deployment: deploymentSchema }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["deployment_not_found", "deployment_stopped"]),
  }),
]);

export const stopDeploymentResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), deployment: deploymentSchema }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["deployment_not_found", "no_price"]),
  }),
]);

export const switchVersionResultSchema = z.union([
  z.object({
    ok: z.literal(false),
    error: z.literal("script_failed"),
    failure: backtestErrorSchema,
  }),
  z.object({ ok: z.literal(true), deployment: deploymentSchema }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["deployment_not_found", "deployment_stopped"]),
  }),
  z.object({ ok: z.literal(false), error: z.literal("no_market_data") }),
  z.object({ ok: z.literal(false), error: z.literal("version_not_found") }),
]);

export const checkLiveDeploymentResultSchema = z.discriminatedUnion("ok", [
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
  z.object({
    ok: z.literal(true),
    script: strategyScriptSchema,
    version: strategyVersionSummarySchema,
    config: runConfigSchema,
    maxDrawdownPct: z.string(),
    warnings: z.array(liveStartWarningSchema),
    backtestSample: z
      .object({ days: z.number(), tradeCount: z.number(), small: z.boolean() })
      .nullable(),
  }),
]);

export const liveStopResultSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), deployment: deploymentSchema }),
  z.object({ ok: z.literal(false), error: z.enum(["close_failed", "cancel_failed"]) }),
]);

export const killSwitchPauseResultSchema = z.object({ paused: z.number() });
