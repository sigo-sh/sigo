import { z } from "zod";

import { EMAIL_TEXT_PATTERN } from "@sigla/agent-tooling";
import { DecimalStringSchema } from "@sigla/shared-kernel/server";

import { CoinSchema, ConditionKindSchema } from "./condition";
import {
  CALENDAR_ID_PATTERN,
  GMAIL_AUTH_RESULTS,
  GMAIL_ID_PATTERN,
  GMAIL_SYSTEM_LABELS,
  RESPONSE_STATUSES,
} from "./connectorFacts";
import { MAX_HIT_EMAILS, MAX_HIT_EVENTS } from "./routineEnums";

// 条件命中的结构化记录（`runs.hits_json` 的内容）：Run 是核心实体，hits 的形状由产出方 routines 定义。

/**
 * 日程临近命中里的一个日程（ADR-0297 §5）：只放 ADR-0292 §2 的 (a)(b) 字段——标题 / 描述 / 地点（(c)）永不进快照，所以 Run 开始时不污染。
 * `eventId` / `calendarId` 是 (b)：Routine 走的模型不是不训练的模型时（ADR-0299 §5 第 2 条）快照只带 (a)，这两个字段不出现。
 */
export const CalendarHitEventSchema = z.strictObject({
  eventId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{1,1024}$/)
    .optional(),
  calendarId: z.string().regex(CALENDAR_ID_PATTERN).optional(),
  /** 定时事件是带偏移的时刻，全天事件是日期。 */
  start: z.union([z.iso.datetime({ offset: true }), z.iso.date()]),
  end: z.union([z.iso.datetime({ offset: true }), z.iso.date()]),
  allDay: z.boolean(),
  organizerIsSelf: z.boolean(),
  selfResponse: z.enum(RESPONSE_STATUSES).nullable(),
  attendeeCount: z.int().min(0),
});
export type CalendarHitEvent = z.infer<typeof CalendarHitEventSchema>;

/**
 * 收到邮件命中里的一封邮件（ADR-0297 §4 / §5）：只放 (a)(b) 字段——主题 / 摘要 / 正文（(c)）永不进快照。邮件 id、时间、系统标签、DKIM / SPF
 * 判定与对齐是 (a)；发件地址是 (b)：Routine 走的模型不是不训练的模型时（ADR-0299 §5 第 2 条）快照只带 (a)，`from` 不出现。
 */
export const EmailHitMessageSchema = z.strictObject({
  messageId: z.string().regex(GMAIL_ID_PATTERN),
  /** 读正文要的线程 id（`gmail__get_thread`）。 */
  threadId: z.string().regex(GMAIL_ID_PATTERN),
  date: z.iso.datetime(),
  from: z.string().regex(EMAIL_TEXT_PATTERN).optional(),
  dkim: z.enum(GMAIL_AUTH_RESULTS),
  spf: z.enum(GMAIL_AUTH_RESULTS),
  /** Gmail 判 DKIM 通过且签名域与发件域对齐。 */
  dkimAligned: z.boolean(),
  labels: z.array(z.enum(GMAIL_SYSTEM_LABELS)),
});
export type EmailHitMessage = z.infer<typeof EmailHitMessageSchema>;

/**
 * 一次条件命中（SIGLA-1644）：模型据此写解读，推送只用 kind + coin，线程展示 observed 与阈值。日程临近（ADR-0297）：`observed` = 本拍成立的日程数、
 * `threshold` = 提前量（分钟）、`coin` 恒 null，`events` 带至多 {@link MAX_HIT_EVENTS} 个日程的 (a)(b) 字段。收到邮件：`observed` = 本拍符合的
 * 邮件总数、`threshold` 恒 1、`emails` 带至多 {@link MAX_HIT_EMAILS} 封的 (a)(b) 字段。
 */
export const RunHitSchema = z.strictObject({
  conditionIndex: z.int().min(0),
  kind: ConditionKindSchema,
  /** 账户级条件（保证金率）没有币种。 */
  coin: CoinSchema.nullable(),
  observed: DecimalStringSchema,
  threshold: DecimalStringSchema,
  checkedAt: z.iso.datetime(),
  dataTime: z.iso.datetime(),
  events: z.array(CalendarHitEventSchema).max(MAX_HIT_EVENTS).optional(),
  emails: z.array(EmailHitMessageSchema).max(MAX_HIT_EMAILS).optional(),
});
export type RunHit = z.infer<typeof RunHitSchema>;

/** `runs.hits_json` 的载荷：带版本号的包装，domain 校验后才落库。 */
export const RunHitsPayloadSchema = z.strictObject({
  v: z.literal(1),
  hits: z.array(RunHitSchema).min(1),
});
