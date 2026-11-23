import { z } from "zod";

/** Routine 触发器：定时 / 条件 / webhook（每种带协议版本 `v`）。 */
export const routineTriggerInputSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("schedule"),
    v: z.literal(1),
    cadence: z.enum(["daily", "weekdays", "weekly"]),
    time: z.string(),
    tz: z.string(),
    weekday: z.number().optional(),
  }),
  z.strictObject({
    type: z.literal("condition"),
    v: z.literal(1),
    intervalMin: z.union([z.literal(15), z.literal(5), z.literal(30), z.literal(60)]),
    conditions: z.array(
      z.discriminatedUnion("kind", [
        z.strictObject({
          kind: z.literal("price_cross"),
          v: z.literal(1),
          coin: z.string(),
          direction: z.enum(["above", "below"]),
          price: z.string(),
        }),
        z.strictObject({
          kind: z.literal("liquidation_distance"),
          v: z.literal(1),
          target: z.discriminatedUnion("scope", [
            z.strictObject({ scope: z.literal("coin"), coin: z.string() }),
            z.strictObject({ scope: z.literal("held") }),
          ]),
          thresholdPct: z.string(),
        }),
        z.strictObject({
          kind: z.literal("margin_ratio"),
          v: z.literal(1),
          threshold: z.string(),
        }),
        z.strictObject({
          kind: z.literal("funding_rate"),
          v: z.literal(1),
          target: z.discriminatedUnion("scope", [
            z.strictObject({ scope: z.literal("coin"), coin: z.string() }),
            z.strictObject({ scope: z.literal("held") }),
          ]),
          side: z.enum(["long_pays", "short_pays", "either", "adverse"]),
          hourlyRatePct: z.string(),
        }),
        z.strictObject({
          kind: z.literal("position_change"),
          v: z.literal(1),
          target: z.discriminatedUnion("scope", [
            z.strictObject({ scope: z.literal("coin"), coin: z.string() }),
            z.strictObject({ scope: z.literal("all") }),
          ]),
          sizeChangePct: z.string().optional(),
        }),
        z.strictObject({
          kind: z.literal("calendar_upcoming"),
          v: z.literal(1),
          connectionId: z.string(),
          calendarIds: z.array(z.string()),
          leadMin: z.number(),
          acceptedOnly: z.boolean(),
          attendees: z.enum(["any", "with_others", "alone"]),
          skipAllDay: z.boolean(),
        }),
        z.strictObject({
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
  z.strictObject({ type: z.literal("webhook"), v: z.literal(1) }),
]);

export const createRoutineInputSchema = z.strictObject({
  name: z.string(),
  task: z.string(),
  trigger: routineTriggerInputSchema,
  modelSlot: z.enum(["check", "chat"]).optional(),
  enabled: z.boolean().optional(),
  autoTrade: z.strictObject({ budgetUsd: z.string() }).nullable().optional(),
  desktopNodeId: z.string().nullable().optional(),
});

export const updateRoutineInputSchema = z.strictObject({
  name: z.string().optional(),
  task: z.string().optional(),
  trigger: routineTriggerInputSchema.optional(),
  modelSlot: z.enum(["check", "chat"]).optional(),
  enabled: z.boolean().optional(),
  autoTrade: z.strictObject({ budgetUsd: z.string() }).nullable().optional(),
  desktopNodeId: z.string().nullable().optional(),
});
