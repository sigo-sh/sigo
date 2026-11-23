import { z } from "zod";

import { ConditionSchema, HlConditionSchema, type Condition } from "./condition";
import { CHECK_INTERVALS_MIN, MAX_CONDITIONS_PER_ROUTINE, SCHEDULE_CADENCES } from "./routineEnums";

// Routine 的触发器（SIGLA-1648 §1.5 `trigger_json`，`v: 1`）。不存 raw cron：SDK cron 按 UTC，
// 用户时区 + DST 由 `nextFireAt` 在应用层算出下一次，再挂一次性 schedule。

/** IANA 时区名。挡 `+01:00` 这类 offset 写法（ES2024 起 Intl 也收，但不跟 DST）。 */
export const IanaTimeZoneSchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+)*$/, { message: "must be an IANA zone name" })
  .refine(isSupportedTimeZone, { message: "unknown IANA time zone" });

function isSupportedTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** 本地时刻 `HH:mm`（24h）。 */
export const WallClockTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "must be HH:mm" });

/** ISO 星期：1 = 周一 … 7 = 周日。 */
export const IsoWeekdaySchema = z.int().min(1).max(7);

export const ScheduleCadenceSchema = z.enum(SCHEDULE_CADENCES);

export const ScheduleTriggerSchema = z
  .strictObject({
    type: z.literal("schedule"),
    v: z.literal(1),
    cadence: ScheduleCadenceSchema,
    time: WallClockTimeSchema,
    weekday: IsoWeekdaySchema.optional(),
    tz: IanaTimeZoneSchema,
  })
  // weekday 只对 weekly 有意义：weekly 必须带、其余不许带（免得「每天 + 周三」这种歧义落库）。
  .refine((t) => (t.cadence === "weekly") === (t.weekday !== undefined), {
    message: "weekday is required for weekly cadence and forbidden otherwise",
    path: ["weekday"],
  });

export { CHECK_INTERVALS_MIN };
export type CheckInterval = (typeof CHECK_INTERVALS_MIN)[number];
export { MAX_CONDITIONS_PER_ROUTINE };

function conditionTriggerShape<T extends z.ZodType>(condition: T) {
  return z.strictObject({
    type: z.literal("condition"),
    v: z.literal(1),
    intervalMin: z.literal(CHECK_INTERVALS_MIN),
    /** 1~5 个，任一成立即命中（不做 AND / 嵌套）。 */
    conditions: z.array(condition).min(1).max(MAX_CONDITIONS_PER_ROUTINE),
  });
}

/** 日程临近的提前量不小于检查间隔（ADR-0297 §3：保证不会因为节拍漏掉）。 */
export function leadCoversInterval(trigger: {
  readonly intervalMin: number;
  readonly conditions: readonly Condition[];
}): boolean {
  return trigger.conditions.every(
    (condition) =>
      condition.kind !== "calendar_upcoming" || condition.leadMin >= trigger.intervalMin,
  );
}

export const ConditionTriggerSchema = conditionTriggerShape(ConditionSchema).refine(
  leadCoversInterval,
  { message: "leadMin must be at least the check interval", path: ["conditions"] },
);

/**
 * webhook 触发器（ADR-0305 §1）：v1 无参数，外部方 POST 一封来件即起 Run。令牌不进规范形（规范形进确认卡与改前改后比对，不能带秘密）：
 * 令牌是挂在 Routine 上的独立存储（`routine_webhook_tokens`），触发器改离 webhook / 删 Routine 即作废。
 */
export const WebhookTriggerSchema = z.strictObject({
  type: z.literal("webhook"),
  v: z.literal(1),
});

export const TriggerSchema = z.discriminatedUnion("type", [
  ScheduleTriggerSchema,
  ConditionTriggerSchema,
  WebhookTriggerSchema,
]);

/**
 * 对话提议（`propose_routine` / `propose_routine_update` 的模型入参）收的触发器：条件只收 HL 那五种——connector 条件引用连接 id，只在
 * Routine 编辑表单里建（ADR-0297 落地裁剪，SIGLA-2403）。webhook 照收（ADR-0305 §10）：规范形不带令牌，批准后也不签发。
 * 是 {@link TriggerSchema} 的子集，落库照走它。
 */
export const ProposalTriggerSchema = z.discriminatedUnion("type", [
  ScheduleTriggerSchema,
  conditionTriggerShape(HlConditionSchema),
  WebhookTriggerSchema,
]);

export type ScheduleTrigger = z.infer<typeof ScheduleTriggerSchema>;
export type ConditionTrigger = z.infer<typeof ConditionTriggerSchema>;
export type WebhookTrigger = z.infer<typeof WebhookTriggerSchema>;
export type Trigger = z.infer<typeof TriggerSchema>;
