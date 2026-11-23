import { z } from "zod";

// apps/bot 的 bot / Run / Routine / webhook / 确认卡视图（ADR-0319，SIG-228）。由 TS 编译器从领域类型生成后各存一份（契约不能
// import domain）：`contractConformance.test.ts` 在 tsc 层双向守同形。响应宽进。

export const botAvatarSchema = z.object({
  shape: z.enum([
    "coin",
    "candles",
    "bull",
    "bear",
    "diamond",
    "rocket",
    "bolt",
    "shield",
    "bell",
    "hourglass",
    "pie",
    "trend",
    "whale",
    "goldbar",
    "coins",
  ]),
  color: z.enum([
    "red",
    "orange",
    "amber",
    "green",
    "teal",
    "cyan",
    "blue",
    "indigo",
    "violet",
    "fuchsia",
    "pink",
    "slate",
  ]),
});

export const botViewSchema = z.object({
  botId: z.string(),
  name: z.string(),
  instructions: z.string(),
  avatar: botAvatarSchema,
  templateKey: z.enum(["morning_brief", "risk_watch", "trade_review"]).nullable(),
  notificationsMuted: z.boolean(),
  lastMessageAt: z.string().nullable(),
  lastMessagePreview: z.string().nullable(),
  unread: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const runViewSchema = z.object({
  runId: z.string(),
  source: z.enum(["user", "routine", "desktop_command"]),
  routineId: z.string().nullable(),
  status: z.enum(["running", "succeeded", "failed", "cancelled"]),
  failureReason: z
    .enum([
      "cancelled",
      "invalid_key",
      "out_of_credit",
      "allowance_exhausted",
      "rate_limited",
      "plan_limit_reached",
      "model_error",
      "tool_budget_exceeded",
      "timeout",
      "internal",
    ])
    .nullable(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  modelSlot: z.enum(["chat", "check"]),
  provider: z.string().nullable(),
  modelId: z.string().nullable(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  cachedTokens: z.number(),
  costEstimateUsd: z.string().nullable(),
  planAllowanceUsd: z.string().nullable(),
  toolCallCount: z.number(),
  searchCount: z.number(),
  readUntrusted: z.boolean(),
  toolCalls: z.array(
    z.object({
      seq: z.number(),
      tool: z.string(),
      ok: z.boolean(),
      errorCode: z.string().nullable(),
      durationMs: z.number(),
      sourceUrls: z.array(z.string()).nullable(),
    }),
  ),
  hits: z
    .array(
      z.object({
        conditionIndex: z.number(),
        kind: z.enum([
          "price_cross",
          "liquidation_distance",
          "margin_ratio",
          "funding_rate",
          "position_change",
          "calendar_upcoming",
          "email_received",
        ]),
        coin: z.string().nullable(),
        observed: z.string(),
        threshold: z.string(),
        checkedAt: z.string(),
        dataTime: z.string(),
        events: z
          .array(
            z.object({
              start: z.string(),
              end: z.string(),
              allDay: z.boolean(),
              organizerIsSelf: z.boolean(),
              selfResponse: z.enum(["needsAction", "declined", "tentative", "accepted"]).nullable(),
              attendeeCount: z.number(),
              eventId: z.string().optional(),
              calendarId: z.string().optional(),
            }),
          )
          .optional(),
        emails: z
          .array(
            z.object({
              messageId: z.string(),
              threadId: z.string(),
              date: z.string(),
              dkim: z.enum(["pass", "fail", "none"]),
              spf: z.enum(["pass", "fail", "none"]),
              dkimAligned: z.boolean(),
              labels: z.array(
                z.enum([
                  "INBOX",
                  "UNREAD",
                  "STARRED",
                  "IMPORTANT",
                  "SENT",
                  "DRAFT",
                  "SPAM",
                  "TRASH",
                  "CATEGORY_PERSONAL",
                  "CATEGORY_SOCIAL",
                  "CATEGORY_PROMOTIONS",
                  "CATEGORY_UPDATES",
                  "CATEGORY_FORUMS",
                ]),
              ),
              from: z.string().optional(),
            }),
          )
          .optional(),
      }),
    )
    .nullable(),
  firstMessageId: z.string().nullable(),
  lastMessageId: z.string().nullable(),
});

export const approvalViewSchema = z.object({
  approvalId: z.string(),
  kind: z.enum(["venue_write", "persistent_change", "computer_effect", "external_write"]),
  action: z.string(),
  status: z.enum(["failed", "pending", "approved", "executed", "denied", "expired"]),
  deadline: z.string(),
  result: z.unknown(),
  resolvedAt: z.string().nullable(),
});

export const skillAutoDisabledSchema = z.object({
  skillId: z.string(),
  name: z.string(),
  title: z.string().nullable(),
});
