import { z } from "zod";

import { accountReadBusyResultSchema, runConfigSchema } from "./base";
import { liveWriteOutcomeWireSchema, liveWriteRequestWireSchema } from "./liveWriteWire";
import { backtestErrorSchema } from "./strategyViews";

export const deploymentModeSchema = z.enum(["paper", "live"]);

export const deploymentStatusSchema = z.enum(["running", "paused", "stopped"]);

export const pauseReasonSchema = z.enum([
  "unknown",
  "user",
  "errors",
  "dormant",
  "drift",
  "rejections",
  "delegation_expiring",
  "delegation_revoked",
  "kill_switch",
]);

export const stopReasonSchema = z.enum(["user", "drawdown", "liquidated"]);

export const deploymentAccountSchema = z.object({
  cash: z.string(),
  equity: z.string(),
  fees: z.object({ hl: z.string(), builder: z.string() }),
  funding: z.string(),
  position: z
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

export const deploymentEventSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("rule_notification"),
    time: z.number(),
    ruleId: z.string(),
  }),
  z.object({
    kind: z.literal("live_write"),
    time: z.number(),
    intentId: z.string(),
    request: liveWriteRequestWireSchema,
    outcome: liveWriteOutcomeWireSchema,
  }),
  z.object({
    kind: z.literal("partial_fill"),
    time: z.number(),
    intentId: z.string(),
    requestedSize: z.string(),
    filledSize: z.string(),
  }),
  z.object({
    kind: z.literal("rejected_signal"),
    time: z.number(),
    intentId: z.string(),
    reasons: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("live_skipped"),
    time: z.number(),
    intentId: z.string(),
    reason: z.string(),
  }),
  z.object({
    kind: z.literal("live_deferred"),
    time: z.number(),
    intentId: z.string(),
    until: z.number(),
  }),
  z.object({
    kind: z.literal("live_unknown"),
    time: z.number(),
    cloid: z.string(),
  }),
  z.object({
    kind: z.literal("unknown_resolved"),
    time: z.number(),
    cloid: z.string().nullable(),
    status: z.string(),
  }),
  z.object({
    kind: z.literal("stale_pending_bar"),
    time: z.number(),
    barOpenTime: z.number(),
  }),
  z.object({
    kind: z.literal("bars_missing"),
    time: z.number(),
    from: z.number(),
    to: z.number(),
    waiting: z.exactOptional(z.literal(true)),
  }),
  z.object({
    kind: z.literal("fee_reconciled"),
    time: z.number(),
    intentId: z.string(),
    oid: z.number(),
    size: z.string(),
    hlFee: z.string(),
    builderFee: z.string(),
  }),
  z.object({
    kind: z.literal("position_drift"),
    time: z.number(),
    expected: z.string(),
    actual: z.string(),
    actualEntryPrice: z.exactOptional(z.string().nullable()),
  }),
  z.object({
    kind: z.literal("drift_settled"),
    time: z.number(),
    from: z.string(),
    to: z.string(),
  }),
  z.object({
    kind: z.literal("fill"),
    time: z.number(),
    fill: z.object({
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
    /** 实盘回执成交的结算标注（暂记 / 部分成交，SIGLA-2054）：只在事件翻页里出现。 */
    settlement: z.exactOptional(
      z.object({ provisional: z.boolean(), requestedSize: z.string().nullable() }),
    ),
  }),
  z.object({
    kind: z.literal("trade"),
    time: z.number(),
    trade: z.object({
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
  }),
  z.object({
    kind: z.literal("skipped"),
    time: z.number(),
    order: z.object({
      time: z.number(),
      orderId: z.string(),
      reason: z.enum(["size_below_lot", "no_equity", "insufficient_margin", "invalid_risk_stop"]),
    }),
  }),
  z.object({
    kind: z.literal("error"),
    time: z.number(),
    error: backtestErrorSchema,
  }),
  z.object({
    kind: z.literal("paused"),
    time: z.number(),
    reason: pauseReasonSchema,
  }),
  z.object({ kind: z.literal("resumed"), time: z.number() }),
  z.object({
    kind: z.literal("version_switched"),
    time: z.number(),
    from: z.string(),
    to: z.string(),
  }),
  z.object({
    kind: z.literal("stopped"),
    time: z.number(),
    reason: stopReasonSchema,
  }),
  z.object({
    kind: z.literal("engine_upgraded"),
    time: z.number(),
    from: z.string(),
    to: z.string(),
    changes: z.array(z.object({ version: z.string(), summary: z.string() })),
  }),
]);

export const deploymentSchema = z.object({
  id: z.string(),
  mode: deploymentModeSchema,
  scriptId: z.string(),
  versionId: z.string(),
  runConfigId: z.string(),
  config: runConfigSchema,
  status: deploymentStatusSchema,
  pauseReason: z
    .enum([
      "unknown",
      "user",
      "errors",
      "dormant",
      "drift",
      "rejections",
      "delegation_expiring",
      "delegation_revoked",
      "kill_switch",
    ])
    .nullable(),
  stopReason: z.enum(["user", "drawdown", "liquidated"]).nullable(),
  startedAt: z.number(),
  stoppedAt: z.number().nullable(),
  cursor: z.number(),
  lastClose: z.string(),
  nextRunAt: z.number().nullable(),
  maxDrawdownPct: z.string().nullable(),
  peakEquity: z.string(),
  consecutiveErrors: z.number(),
  muted: z.boolean(),
  engineVersion: z.string(),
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

export const deploymentListItemSchema = z.object({
  deployment: deploymentSchema,
  account: deploymentAccountSchema,
  scriptName: z.string(),
  versionNumber: z.number(),
});

export const deploymentViewSchema = z.object({
  deployment: deploymentSchema,
  account: deploymentAccountSchema,
  scriptName: z.exactOptional(z.string()),
  versionNumber: z.exactOptional(z.number()),
  events: z.array(deploymentEventSchema),
  engineUpgrades: z.array(deploymentEventSchema),
});

export const sequencedDeploymentEventSchema = z.intersection(
  deploymentEventSchema,
  z.object({ seq: z.number() }),
);

export const deploymentPerformanceSchema = z.object({
  stats: z.object({
    initialCapital: z.string(),
    equity: z.string(),
    totalReturnPct: z.string(),
    maxDrawdownPct: z.string(),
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
    tradeCount: z.number(),
    winningTrades: z.number(),
    losingTrades: z.number(),
    winRatePct: z.string().nullable(),
    payoffRatio: z.string().nullable(),
    profitFactor: z.string().nullable(),
    netPnl: z.string(),
    annualizedReturnPct: z.string().nullable(),
    sharpeRatio: z.string().nullable(),
    sortinoRatio: z.string().nullable(),
    calmarRatio: z.string().nullable(),
  }),
  distribution: z.array(z.object({ from: z.string(), to: z.string(), count: z.number() })),
  daily: z.array(z.object({ day: z.number(), pnl: z.string() })),
});

export const livePositionDriftSchema = z.object({
  ok: z.literal(false),
  error: z.literal("position_drift"),
  recorded: z.object({ size: z.string(), entryPrice: z.string().nullable() }),
  actual: z.object({ size: z.string(), entryPrice: z.string().nullable() }),
});

export const resumeDormantResultSchema = z.object({
  resumed: z.array(deploymentSchema),
  failed: z.array(
    z.object({
      deploymentId: z.string(),
      result: z.union([
        livePositionDriftSchema,
        accountReadBusyResultSchema,
        z.object({
          ok: z.literal(false),
          error: z.literal("script_failed"),
          failure: backtestErrorSchema,
        }),
        z.object({
          ok: z.literal(false),
          error: z.enum(["deployment_not_found", "deployment_stopped"]),
        }),
        z.object({ ok: z.literal(false), error: z.literal("no_market_data") }),
        z.object({ ok: z.literal(false), error: z.literal("phone_only") }),
        z.object({ ok: z.literal(false), error: z.literal("outcome_unknown") }),
        z.object({
          ok: z.literal(false),
          error: z.enum(["delegation_expiring", "delegation_inactive"]),
        }),
        z.object({ ok: z.literal(false), error: z.literal("kill_switch") }),
      ]),
    }),
  ),
});
