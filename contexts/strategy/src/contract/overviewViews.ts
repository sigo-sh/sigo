import { z } from "zod";

import { deploymentModeSchema, deploymentSchema, deploymentStatusSchema } from "./deploymentViews";
import {
  backtestRecordSchema,
  equityPointSchema,
  storedRunConfigSchema,
  strategyBotSchema,
  strategyScriptSchema,
  strategyVersionSummarySchema,
} from "./strategyViews";

export const deploymentSummarySchema = z.object({
  id: z.string(),
  versionId: z.string(),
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
  startedAt: z.number(),
});

export const strategyOverviewItemSchema = z.object({
  script: strategyScriptSchema,
  versionCount: z.number(),
  latestVersion: strategyVersionSummarySchema.nullable(),
  deployments: z.array(deploymentSummarySchema),
  liveDeployments: z.array(deploymentSummarySchema),
});

export const strategyListSchema = z.object({
  scripts: z.array(
    z.object({
      performance: z.object({
        live: z
          .object({
            curve: z.array(z.object({ time: z.number(), equity: z.string() })),
            deployments: z.number(),
            capital: z.string(),
            equity: z.string(),
            netPnl: z.string(),
            returnPct: z.string(),
            todayPnl: z.string(),
          })
          .nullable(),
        paper: z
          .object({
            curve: z.array(z.object({ time: z.number(), equity: z.string() })),
            deployments: z.number(),
            capital: z.string(),
            equity: z.string(),
            netPnl: z.string(),
            returnPct: z.string(),
            todayPnl: z.string(),
          })
          .nullable(),
      }),
      activeRuns: z.array(
        z.object({
          deployment: deploymentSchema,
          equity: z.string(),
          netPnl: z.string(),
          returnPct: z.string(),
          todayPnl: z.string(),
        }),
      ),
      latestBacktest: backtestRecordSchema.nullable(),
      bot: strategyBotSchema.nullable(),
      templateId: z.string().nullable(),
      script: strategyScriptSchema,
      versionCount: z.number(),
      latestVersion: strategyVersionSummarySchema.nullable(),
      deployments: z.array(deploymentSummarySchema),
      liveDeployments: z.array(deploymentSummarySchema),
    }),
  ),
  summary: z.object({
    activeDeployments: z.number(),
    pausedDeployments: z.number(),
    live: z
      .object({
        deployments: z.number(),
        capital: z.string(),
        equity: z.string(),
        netPnl: z.string(),
        returnPct: z.string(),
        todayPnl: z.string(),
      })
      .nullable(),
    paper: z
      .object({
        deployments: z.number(),
        capital: z.string(),
        equity: z.string(),
        netPnl: z.string(),
        returnPct: z.string(),
        todayPnl: z.string(),
      })
      .nullable(),
  }),
});

export const botStrategySchema = z.object({
  script: strategyScriptSchema,
  threadId: z.string().nullable(),
  activeDeployments: z.number(),
  liveDeployments: z.number(),
});

export const strategyDetailSchema = z.object({
  bot: strategyBotSchema.nullable(),
  script: strategyScriptSchema,
  versions: z.array(strategyVersionSummarySchema),
  runConfigs: z.array(storedRunConfigSchema),
  performance: z.object({
    live: z
      .object({
        curve: z.array(z.object({ time: z.number(), equity: z.string() })),
        deployments: z.number(),
        capital: z.string(),
        equity: z.string(),
        netPnl: z.string(),
        returnPct: z.string(),
        todayPnl: z.string(),
      })
      .nullable(),
    paper: z
      .object({
        curve: z.array(z.object({ time: z.number(), equity: z.string() })),
        deployments: z.number(),
        capital: z.string(),
        equity: z.string(),
        netPnl: z.string(),
        returnPct: z.string(),
        todayPnl: z.string(),
      })
      .nullable(),
  }),
  deploymentRuns: z.array(
    z.object({
      deployment: deploymentSchema,
      equity: z.string(),
      netPnl: z.string(),
      returnPct: z.string(),
      todayPnl: z.string(),
      curve: z.array(equityPointSchema),
    }),
  ),
  stoppedDeployments: z.number(),
});

export const customObservationDeploymentSchema = z.object({
  deploymentId: z.string(),
  mode: deploymentModeSchema,
  status: deploymentStatusSchema,
});

export const customObservationUseSchema = z.object({
  scriptId: z.string(),
  scriptName: z.string(),
  versionId: z.string(),
  versionNumber: z.number(),
  revision: z.number(),
  behind: z.boolean(),
  latestVersion: z.boolean(),
  deployments: z.array(customObservationDeploymentSchema),
});

export const customObservationListItemSchema = z.object({
  reads: z.array(z.string()),
  usedBy: z.array(customObservationUseSchema),
  id: z.string(),
  output: z.enum(["number", "boolean"]),
  revision: z.number(),
  inputs: z.array(
    z.object({
      name: z.string(),
      label: z.string(),
      kind: z.enum(["number", "boolean"]),
    }),
  ),
  name: z.string(),
  description: z.string(),
  createdAt: z.number(),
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
  updatedAt: z.number(),
});

export const customObservationDetailSchema = z.object({
  reads: z.array(z.string()),
  usedBy: z.array(customObservationUseSchema),
  latestRevision: z.number(),
  id: z.string(),
  revision: z.number(),
  createdAt: z.number(),
  updatedAt: z.number(),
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
  name: z.string(),
  description: z.string(),
  output: z.enum(["number", "boolean"]),
  inputs: z.array(
    z.object({
      name: z.string(),
      label: z.string(),
      kind: z.enum(["number", "boolean"]),
    }),
  ),
  code: z.string(),
});

export const observationUpdateSchema = z.object({
  observationId: z.string(),
  name: z.string(),
  fromRevision: z.number(),
  toRevision: z.number(),
});
