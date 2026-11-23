import { z } from "zod";

import { runConfigSchema, timeframeSchema } from "./base";
import { structuredDefinitionSchema } from "./definitionViews";

export const timeRangeSchema = z.object({ from: z.number(), to: z.number() });

export const paramDeclarationSchema = z.union([
  z.object({
    kind: z.enum(["int", "float"]),
    title: z.string(),
    defval: z.number(),
    minval: z.exactOptional(z.number()),
    maxval: z.exactOptional(z.number()),
  }),
  z.object({ kind: z.literal("bool"), title: z.string(), defval: z.boolean() }),
]);

export const provenanceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("bot"),
    botId: z.string(),
    threadId: z.string().nullable(),
  }),
  z.object({ kind: z.literal("user") }),
]);

export const strategyBotSchema = z.object({
  botId: z.string(),
  threadId: z.string().nullable(),
});

export const strategyScriptSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  createdAt: z.number(),
});

export const strategyVersionSchema = z.object({
  id: z.string(),
  scriptId: z.string(),
  number: z.number(),
  createdAt: z.number(),
  dslVersion: z.number(),
  source: z.string(),
  compiled: z.string(),
  definition: z.exactOptional(structuredDefinitionSchema),
  origin: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("official_template"), templateId: z.string() }),
    z.object({ kind: z.literal("user") }),
  ]),
  params: z.array(paramDeclarationSchema),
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
});

export const strategyVersionSummarySchema = z.object({
  number: z.number(),
  id: z.string(),
  params: z.array(paramDeclarationSchema),
  scriptId: z.string(),
  createdAt: z.number(),
  dslVersion: z.number(),
  origin: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("official_template"), templateId: z.string() }),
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
});

export const storedRunConfigSchema = z.object({
  id: z.string(),
  scriptId: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  config: runConfigSchema,
});

export const backtestErrorSchema = z.object({
  code: z.enum([
    "invalid_argument",
    "indicator_order_changed",
    "invalid_param",
    "invalid_order",
    "invalid_state",
    "state_too_large",
    "runtime_error",
    "cpu_limit_exceeded",
    "memory_limit_exceeded",
    "no_data",
    "leverage_exceeds_market",
    "observation_data_limit",
  ]),
  message: z.string(),
  barTime: z.number().nullable(),
  location: z.object({ line: z.number(), column: z.number() }).nullable(),
  observation: z.exactOptional(
    z.object({
      observationId: z.string(),
      libraryId: z.string(),
      revision: z.number(),
      name: z.string(),
      line: z.number(),
      column: z.number(),
    }),
  ),
});

export const backtestReportSchema = z.object({
  sampleComparison: z.exactOptional(
    z
      .object({
        splitAt: z.number(),
        inSample: z.object({
          totalReturnPct: z.string().nullable(),
          maxDrawdownPct: z.string(),
          tradeCount: z.number(),
          winRatePct: z.string().nullable(),
          payoffRatio: z.string().nullable(),
        }),
        outOfSample: z.object({
          totalReturnPct: z.string().nullable(),
          maxDrawdownPct: z.string(),
          tradeCount: z.number(),
          winRatePct: z.string().nullable(),
          payoffRatio: z.string().nullable(),
        }),
        parameterCount: z.number(),
        warnings: z.object({
          outOfSampleDegradation: z.boolean(),
          tooManyParameters: z.boolean(),
        }),
      })
      .nullable(),
  ),
  marketObservationCoverage: z.exactOptional(
    z.array(
      z.object({
        coin: z.string(),
        source: z.enum(["assetCtx", "predictedFunding"]),
        startedAt: z.number().nullable(),
      }),
    ),
  ),
  coin: z.string(),
  interval: timeframeSchema,
  params: z.array(paramDeclarationSchema),
  dslVersion: z.number(),
  engineVersion: z.string(),
  period: z.object({ from: z.number(), to: z.number(), bars: z.number() }),
  paramValues: z.record(z.string(), z.union([z.boolean(), z.number()])),
  summary: z.object({
    initialCapital: z.string(),
    finalEquity: z.string(),
    totalReturnPct: z.string(),
    maxDrawdownPct: z.string(),
    annualizedReturnPct: z.string().nullable(),
    sharpeRatio: z.string().nullable(),
    sortinoRatio: z.string().nullable(),
    calmarRatio: z.string().nullable(),
    long: z.object({
      tradeCount: z.number(),
      winningTrades: z.number(),
      losingTrades: z.number(),
      winRatePct: z.string().nullable(),
      payoffRatio: z.string().nullable(),
      profitFactor: z.string().nullable(),
      netPnl: z.string(),
    }),
    short: z.object({
      tradeCount: z.number(),
      winningTrades: z.number(),
      losingTrades: z.number(),
      winRatePct: z.string().nullable(),
      payoffRatio: z.string().nullable(),
      profitFactor: z.string().nullable(),
      netPnl: z.string(),
    }),
    buyAndHold: z.object({ finalEquity: z.string(), returnPct: z.string() }),
    fees: z.object({ hl: z.string(), builder: z.string(), total: z.string() }),
    funding: z.string(),
    liquidations: z.number(),
    tradeCount: z.number(),
    winningTrades: z.number(),
    losingTrades: z.number(),
    winRatePct: z.string().nullable(),
    payoffRatio: z.string().nullable(),
    profitFactor: z.string().nullable(),
    netPnl: z.string(),
  }),
  openPosition: z
    .object({
      entryId: z.string(),
      direction: z.enum(["long", "short"]),
      size: z.string(),
      entryTime: z.number(),
      entryPrice: z.string(),
      unrealizedPnl: z.string(),
    })
    .nullable(),
});

export const backtestRecordSchema = z.object({
  id: z.string(),
  versionId: z.string(),
  runConfigId: z.string(),
  config: runConfigSchema,
  requestedRange: timeRangeSchema,
  range: timeRangeSchema,
  truncated: z.boolean(),
  dataRevision: z.number().nullable(),
  engineVersion: z.string(),
  createdAt: z.number(),
  outcome: z.discriminatedUnion("status", [
    z.object({ status: z.literal("completed"), result: backtestReportSchema }),
    z.object({ status: z.literal("failed"), error: backtestErrorSchema }),
  ]),
});

export const equityPointSchema = z.object({
  time: z.number(),
  equity: z.string(),
  buyAndHold: z.string(),
});

export const backtestDetailsSchema = z.object({
  equityCurve: z.array(equityPointSchema),
  trades: z.array(
    z.object({
      entryId: z.string(),
      direction: z.enum(["long", "short"]),
      size: z.string(),
      entryTime: z.number(),
      entryPrice: z.string(),
      exitTime: z.number(),
      exitPrice: z.string(),
      grossPnl: z.string(),
      hlFee: z.string(),
      builderFee: z.string(),
      funding: z.string(),
      forfeitedMargin: z.string(),
      netPnl: z.string(),
      mae: z.string(),
      mfe: z.string(),
      maePct: z.string(),
      mfePct: z.string(),
      entryReason: z.string().nullable(),
      exitOrderId: z.string(),
      exitTrigger: z.enum([
        "market",
        "limit",
        "breakout",
        "stop",
        "take_profit",
        "trailing_stop",
        "liquidation",
        "manual",
      ]),
      exitReason: z.string().nullable(),
      partial: z.exactOptional(z.literal(true)),
    }),
  ),
  fills: z.array(
    z.object({
      time: z.number(),
      orderId: z.string(),
      action: z.enum(["open", "close"]),
      side: z.enum(["buy", "sell"]),
      price: z.string(),
      size: z.string(),
      notional: z.string(),
      hlFee: z.string(),
      builderFee: z.string(),
      trigger: z.enum([
        "market",
        "limit",
        "breakout",
        "stop",
        "take_profit",
        "trailing_stop",
        "liquidation",
        "manual",
      ]),
      reason: z.string().nullable(),
      positionChange: z.exactOptional(z.enum(["add", "reduce"])),
    }),
  ),
  skippedOrders: z.array(
    z.object({
      time: z.number(),
      orderId: z.string(),
      reason: z.enum(["size_below_lot", "no_equity", "insufficient_margin", "invalid_risk_stop"]),
    }),
  ),
  notifications: z.exactOptional(
    z.array(
      z.object({
        kind: z.literal("rule_notification"),
        time: z.number(),
        ruleId: z.string(),
      }),
    ),
  ),
});

export const backtestableRangeSchema = z.object({
  coin: z.string(),
  interval: timeframeSchema,
  funding: timeRangeSchema.nullable(),
  from: z.number(),
  to: z.number(),
});

export const officialTemplateSchema = z.union([
  z.object({
    kind: z.literal("code"),
    supersededBy: z.string(),
    source: z.string(),
    id: z.string(),
    name: z.string(),
    description: z.string(),
    params: z.array(paramDeclarationSchema),
  }),
  z.object({
    kind: z.literal("structured"),
    definition: structuredDefinitionSchema,
    id: z.string(),
    name: z.string(),
    description: z.string(),
    source: z.string(),
    params: z.array(paramDeclarationSchema),
  }),
]);

export const quotaUsageSchema = z.object({
  backtests: z.object({
    used: z.number(),
    limit: z.number(),
    resetsAt: z.number(),
  }),
  deployments: z.object({ active: z.number(), limit: z.number() }),
  liveEnabled: z.boolean(),
});

export const strategyGuideSchema = z.object({
  dslVersion: z.number(),
  text: z.string(),
});
