import { z } from "zod";

export const routineRunViewSchema = z.object({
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

export const routineViewSchema = z.object({
  routineId: z.string(),
  botId: z.string(),
  name: z.string(),
  task: z.string(),
  trigger: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("schedule"),
      v: z.literal(1),
      cadence: z.enum(["daily", "weekdays", "weekly"]),
      time: z.string(),
      tz: z.string(),
      weekday: z.number().optional(),
    }),
    z.object({
      type: z.literal("condition"),
      v: z.literal(1),
      intervalMin: z.union([z.literal(15), z.literal(5), z.literal(30), z.literal(60)]),
      conditions: z.array(
        z.discriminatedUnion("kind", [
          z.object({
            kind: z.literal("price_cross"),
            v: z.literal(1),
            coin: z.string(),
            direction: z.enum(["above", "below"]),
            price: z.string(),
          }),
          z.object({
            kind: z.literal("liquidation_distance"),
            v: z.literal(1),
            target: z.discriminatedUnion("scope", [
              z.object({ scope: z.literal("coin"), coin: z.string() }),
              z.object({ scope: z.literal("held") }),
            ]),
            thresholdPct: z.string(),
          }),
          z.object({
            kind: z.literal("margin_ratio"),
            v: z.literal(1),
            threshold: z.string(),
          }),
          z.object({
            kind: z.literal("funding_rate"),
            v: z.literal(1),
            target: z.discriminatedUnion("scope", [
              z.object({ scope: z.literal("coin"), coin: z.string() }),
              z.object({ scope: z.literal("held") }),
            ]),
            side: z.enum(["long_pays", "short_pays", "either", "adverse"]),
            hourlyRatePct: z.string(),
          }),
          z.object({
            kind: z.literal("position_change"),
            v: z.literal(1),
            target: z.discriminatedUnion("scope", [
              z.object({ scope: z.literal("coin"), coin: z.string() }),
              z.object({ scope: z.literal("all") }),
            ]),
            sizeChangePct: z.string().optional(),
          }),
          z.object({
            kind: z.literal("calendar_upcoming"),
            v: z.literal(1),
            connectionId: z.string(),
            calendarIds: z.array(z.string()),
            leadMin: z.number(),
            acceptedOnly: z.boolean(),
            attendees: z.enum(["any", "with_others", "alone"]),
            skipAllDay: z.boolean(),
          }),
          z.object({
            kind: z.literal("email_received"),
            v: z.literal(1),
            connectionId: z.string(),
            senders: z.array(z.string()),
            requireDkimAligned: z.boolean(),
            inboxOnly: z.boolean(),
          }),
        ]),
      ),
    }),
    z.object({ type: z.literal("webhook"), v: z.literal(1) }),
  ]),
  modelSlot: z.enum(["chat", "check"]),
  enabled: z.boolean(),
  blocker: z
    .enum([
      "allowance_exhausted",
      "connection",
      "credential",
      "routine_allowance",
      "hosted_unavailable",
      "owner_inactive",
      "paused",
    ])
    .nullable(),
  nextFireAt: z.string().nullable(),
  lastRun: z
    .object({
      runId: z.string(),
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
    })
    .nullable(),
  lastCheckedAt: z.string().nullable(),
  lastError: z.enum(["rate_limited", "upstream_error"]).nullable(),
  checkUnavailable: z.boolean(),
  /** 交易执行环境此刻读不到授权（SIG-47）：`autoTrade` 为 null 不代表没开；旧版服务端不带按 false。 */
  autoTradeUnavailable: z.boolean().default(false),
  autoTrade: z
    .object({
      budgetUsd: z.string(),
      spentUsd: z.string(),
      remainingUsd: z.string(),
      exhausted: z.boolean(),
      since: z.string(),
    })
    .nullable(),
  taskUntrusted: z.boolean(),
  desktopNodeId: z.string().nullable(),
  webhook: z
    .object({
      hasAddress: z.boolean(),
      keyVersion: z.number().nullable(),
      last4: z.string().nullable(),
      createdAt: z.string().nullable(),
      lastDeliveryAt: z.string().nullable(),
      todayNotices: z.array(z.enum(["stale", "busy", "daily_limit"])),
    })
    .nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const routineDetailViewSchema = z.object({
  routine: routineViewSchema,
  runs: z.array(routineRunViewSchema),
});

export const webhookDeliveryViewSchema = z.object({
  deliveryId: z.string(),
  receivedAt: z.string(),
  outcome: z.enum([
    "accepted",
    "stale",
    "busy",
    "daily_limit",
    "queued",
    "duplicate",
    "inactive",
    "too_large",
    "unknown_token",
  ]),
  runId: z.string().nullable(),
  test: z.boolean(),
  contentType: z.string().nullable(),
  bytes: z.number(),
  bodySha256: z.string().nullable(),
  dedupe: z
    .object({
      source: z.enum(["idempotency_key", "webhook_id", "signal_id", "body_sha256"]),
      key: z.string(),
    })
    .nullable(),
  signal: z.object({
    id: z.string().optional(),
    time: z.string().optional(),
    ticker: z.string().optional(),
    action: z.enum(["buy", "sell", "close"]).optional(),
    price: z.string().optional(),
    size: z.string().optional(),
    interval: z.string().optional(),
  }),
  extras: z.record(z.string(), z.union([z.boolean(), z.number()])),
  notes: z.array(
    z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("invalid_field"), field: z.string() }),
      z.object({ kind: z.literal("not_json_object") }),
      z.object({ kind: z.literal("extras_overflow"), dropped: z.number() }),
      z.object({ kind: z.literal("redacted"), field: z.string() }),
    ]),
  ),
  body: z.string(),
  bodyTruncated: z.boolean(),
  sourceIp: z.string().nullable(),
  sourceCountry: z.string().nullable(),
});

export const routineWebhookAddressSchema = z.object({
  url: z.string(),
  webhook: z.object({
    hasAddress: z.boolean(),
    keyVersion: z.number().nullable(),
    last4: z.string().nullable(),
    createdAt: z.string().nullable(),
    lastDeliveryAt: z.string().nullable(),
    todayNotices: z.array(z.enum(["stale", "busy", "daily_limit"])),
  }),
});
