import { z } from "zod";

export const keyFailureSchema = z.object({
  credentialId: z.string(),
  provider: z.enum([
    "anthropic",
    "openai",
    "deepseek",
    "openrouter",
    "kimi",
    "glm",
    "opencode_go",
    "custom",
  ]),
  endpointName: z.string().nullable(),
  region: z.enum(["intl", "cn"]).nullable(),
  reason: z.enum(["invalid_key", "out_of_credit"]),
  since: z.string(),
  chat: z.boolean(),
  check: z.boolean(),
  pausedRoutines: z.number(),
  pausedBotIds: z.array(z.string()),
});

export const modelAccessModeSchema = z.enum(["hosted", "byok"]);

export const ownerViewSchema = z.object({
  status: z.enum(["active", "stopped", "dormant"]),
  purgeAt: z.string().nullable(),
  keyFailures: z.array(keyFailureSchema).nullable(),
  modelAccess: modelAccessModeSchema,
});

export const quotaViewSchema = z.object({
  day: z.string(),
  search: z.object({
    perDay: z.number(),
    used: z.number(),
    remaining: z.number(),
  }),
  push: z.object({
    perDay: z.number(),
    used: z.number(),
    remaining: z.number(),
  }),
});

export const usageViewSchema = z.object({
  from: z.string(),
  to: z.string(),
  buckets: z.array(
    z.object({
      botName: z.string(),
      day: z.string(),
      botId: z.string(),
      runs: z.number(),
      inputTokens: z.number(),
      outputTokens: z.number(),
      cachedTokens: z.number(),
      costEstimateUsd: z.string(),
      unpricedRuns: z.number(),
      compactions: z.number(),
      unpricedCompactions: z.number(),
      planRuns: z.number(),
      planAllowanceUsd: z.string(),
    }),
  ),
  totals: z.object({
    runs: z.number(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    cachedTokens: z.number(),
    costEstimateUsd: z.string(),
    unpricedRuns: z.number(),
    compactions: z.number(),
    unpricedCompactions: z.number(),
    planRuns: z.number(),
    planAllowanceUsd: z.string(),
  }),
});

export const profileEntryViewSchema = z.object({
  entryId: z.string(),
  body: z.string(),
  source: z.enum(["user", "bot_confirmed", "bot_auto"]),
  sourceBotId: z.string().nullable(),
  sourceBotName: z.string().nullable(),
  sourceRunId: z.string().nullable(),
  sourceMessageId: z.string().nullable(),
  revision: z.number(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const profileSnapshotSchema = z.object({
  entries: z.array(profileEntryViewSchema),
  usedPercent: z.number(),
});

export const profileWriteOutcomeSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    change: z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("added"),
        entryId: z.string(),
        revision: z.number(),
        body: z.string(),
      }),
      z.object({
        kind: z.literal("replaced"),
        entryId: z.string(),
        revision: z.number(),
        body: z.string(),
        before: z.object({ entryId: z.string(), body: z.string() }),
      }),
      z.object({
        kind: z.literal("retired"),
        entryId: z.string(),
        revision: z.number(),
        body: z.string(),
      }),
    ]),
    undoneAt: z.string().nullable(),
    message: z.string(),
  }),
  z.object({
    ok: z.literal(false),
    error: z.enum(["profile_full", "entry_changed"]),
    message: z.string(),
  }),
]);

export const modelAccessViewSchema = z.object({
  mode: modelAccessModeSchema,
  hostedUnavailable: z.boolean(),
  usage: z.object({
    usedRatio: z.string(),
    exhausted: z.boolean(),
    resetsAt: z.string(),
    routinesPausedUntil: z.string().nullable(),
    starterExpiresAt: z.string().nullable(),
    history: z.array(z.object({ day: z.string(), usedRatio: z.string() })),
    computerRunSecondsToday: z.string().nullable(),
  }),
});
