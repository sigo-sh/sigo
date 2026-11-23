import { z } from "zod";

import { decimalInRange, PositiveDecimalSchema } from "@sigla/shared-kernel/server";

import { CALENDAR_ID_PATTERN } from "./connectorFacts";
import {
  CALENDAR_ATTENDEE_FILTERS,
  CHECK_INTERVALS_MIN,
  EMAIL_SENDER_PATTERN,
  FUNDING_SIDES,
  MAX_CALENDAR_LEAD_MIN,
  MAX_CALENDARS_PER_CONDITION,
  MAX_EMAIL_SENDERS,
  MAX_FUNDING_HOURLY_PCT,
} from "./routineEnums";

// 条件触发器的条件（SIGLA-1644 五种 HL 条件 + ADR-0297 connector 条件）：封闭集合、带版本号的联合类型 `{ kind, v: 1, … }`，
// 数值一律十进制字符串。库里永不存自由文本条件——对话 / 表单 / 模板三个入口都产出这一种结构，
// 落库前必过本 schema。`strictObject`：多余字段直接拒，免得旧 / 脏载荷静默混进 `trigger_json`。
//
// 单位约定：`*Pct` 是百分数（"10" = 10%，"0.01" = 0.01%/h）；`margin_ratio.threshold` 是比值
// （0.8，与 App 账户卡的保证金率同口径）。coin 是否存在且在主 dex 由 application 用当次 meta 校验。

export const CoinSchema = z.string().min(1).max(32);

const CoinTargetSchema = z.strictObject({ scope: z.literal("coin"), coin: CoinSchema });
/** 检查时取当前持仓的币种；对强平距离即「任一仓位」。 */
const HeldTargetSchema = z.strictObject({ scope: z.literal("held") });
/** 全部币种（含检查时尚未持仓的，开仓也算异动）。 */
const AllTargetSchema = z.strictObject({ scope: z.literal("all") });

export const PriceCrossConditionSchema = z.strictObject({
  kind: z.literal("price_cross"),
  v: z.literal(1),
  coin: CoinSchema,
  direction: z.enum(["above", "below"]),
  price: PositiveDecimalSchema,
});

export const LiquidationDistanceConditionSchema = z.strictObject({
  kind: z.literal("liquidation_distance"),
  v: z.literal(1),
  target: z.discriminatedUnion("scope", [CoinTargetSchema, HeldTargetSchema]),
  /** `|markPx − liquidationPx| ÷ markPx ≤ 阈值`，阈值 ∈ (0, 100%)。 */
  thresholdPct: decimalInRange({ gt: "0", lt: "100" }),
});

export const MarginRatioConditionSchema = z.strictObject({
  kind: z.literal("margin_ratio"),
  v: z.literal(1),
  /** 保证金率达到即成立；1 即强平线，故上界闭在 1。 */
  threshold: decimalInRange({ gt: "0", lte: "1" }),
});

export { MAX_FUNDING_HOURLY_PCT };

export const FundingRateConditionSchema = z.strictObject({
  kind: z.literal("funding_rate"),
  v: z.literal(1),
  target: z.discriminatedUnion("scope", [CoinTargetSchema, HeldTargetSchema]),
  /** 谁付费：多付 / 空付 / 任一 / 对持仓方向不利（没仓位即不成立）。 */
  side: z.enum(FUNDING_SIDES),
  hourlyRatePct: decimalInRange({ gt: "0", lte: MAX_FUNDING_HOURLY_PCT }),
});

export const PositionChangeConditionSchema = z.strictObject({
  kind: z.literal("position_change"),
  v: z.literal(1),
  target: z.discriminatedUnion("scope", [CoinTargetSchema, AllTargetSchema]),
  /** 可选：`szi` 相对变化超过该百分比也算异动；缺省只看开仓 / 平仓 / 反手。 */
  sizeChangePct: PositiveDecimalSchema.optional(),
});

/** 所有者 DO 里的连接 id（UUID；`hl` 是内置连接，不能被 connector 条件引用）。 */
export const ConditionConnectionIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

/**
 * 日程临近（ADR-0297 §3）：某个日程的开始时间落在 `(now, now + leadMin]` 且（事件 id + 开始时间）没命中过即成立。参数只用 ADR-0292 §2 的
 * (a)(b) 字段——不收标题 / 关键词（(c)，也违反「库里不存自由文本条件」）。
 * - `connectionId`：引用的 Google Calendar 连接（所属 bot 至少只读授予，写入时校验）；存 id 不存别名，改名不失效。
 * - `leadMin`：提前量，≥ 检查间隔（触发器级校验，保证不会因节拍漏掉）、≤ 1440。
 * - `acceptedOnly`：只算本人已接受或本人组织的；`attendees`：参会人筛选；`skipAllDay`：跳过全天事件。
 */
export const CalendarUpcomingConditionSchema = z.strictObject({
  kind: z.literal("calendar_upcoming"),
  v: z.literal(1),
  connectionId: ConditionConnectionIdSchema,
  calendarIds: z
    .array(z.string().regex(CALENDAR_ID_PATTERN))
    .min(1)
    .max(MAX_CALENDARS_PER_CONDITION)
    .refine((ids) => new Set(ids).size === ids.length, { message: "calendarIds must be unique" }),
  leadMin: z
    .int()
    .min(Math.min(...CHECK_INTERVALS_MIN))
    .max(MAX_CALENDAR_LEAD_MIN),
  acceptedOnly: z.boolean(),
  attendees: z.enum(CALENDAR_ATTENDEE_FILTERS),
  skipAllDay: z.boolean(),
});

/**
 * 收到邮件（ADR-0297 §4，随 Gmail 发布闸）：增量（`users.history.list` 从上次的 `historyId`）里出现符合全部参数的新邮件即成立。参数只用
 * (a)(b) 字段——不收主题 / 关键词。
 * - `connectionId`：引用的 Gmail 连接（所属 bot 至少只读授予，写入时校验）。
 * - `senders`：发件人白名单，完整邮箱或域名（域名含子域），1~20 项、必填——不允许「任何新邮件」（那等于谁都能唤醒 bot）。
 * - `requireDkimAligned`：要求 Gmail 判 DKIM 通过且签名域与发件域对齐（默认开；关掉时表单警示）。
 * - `inboxOnly`：只看还在收件箱的（默认开，排除已归档）；垃圾邮件 / 回收站 / 自己发出的恒不算。
 */
export const EmailReceivedConditionSchema = z.strictObject({
  kind: z.literal("email_received"),
  v: z.literal(1),
  connectionId: ConditionConnectionIdSchema,
  senders: z
    .array(z.string().regex(EMAIL_SENDER_PATTERN))
    .min(1)
    .max(MAX_EMAIL_SENDERS)
    .refine((items) => new Set(items).size === items.length, { message: "senders must be unique" }),
  requireDkimAligned: z.boolean(),
  inboxOnly: z.boolean(),
});

/** HL 条件（SIGLA-1644 的五种）：对话提议（`propose_routine`）只收这些，connector 条件只能在 Routine 编辑表单里建。 */
export const HL_CONDITION_SCHEMAS = [
  PriceCrossConditionSchema,
  LiquidationDistanceConditionSchema,
  MarginRatioConditionSchema,
  FundingRateConditionSchema,
  PositionChangeConditionSchema,
] as const;

export const HlConditionSchema = z.discriminatedUnion("kind", HL_CONDITION_SCHEMAS);

export const ConditionSchema = z.discriminatedUnion("kind", [
  ...HL_CONDITION_SCHEMAS,
  CalendarUpcomingConditionSchema,
  EmailReceivedConditionSchema,
]);

export type Condition = z.infer<typeof ConditionSchema>;
export type HlCondition = z.infer<typeof HlConditionSchema>;
export type CalendarUpcomingCondition = z.infer<typeof CalendarUpcomingConditionSchema>;
export type EmailReceivedCondition = z.infer<typeof EmailReceivedConditionSchema>;
/** 引用连接的条件（ADR-0297）。 */
export type ConnectorCondition = CalendarUpcomingCondition | EmailReceivedCondition;

export function isConnectorCondition(condition: Condition): condition is ConnectorCondition {
  return condition.kind === "calendar_upcoming" || condition.kind === "email_received";
}

/** 条件种类的封闭集合，从 ConditionSchema 派生，命中记录等处共用。 */
export const ConditionKindSchema = z.enum(
  ConditionSchema.options.map((option) => option.shape.kind.value) as [
    Condition["kind"],
    ...Condition["kind"][],
  ],
);
export type ConditionKind = z.infer<typeof ConditionKindSchema>;
