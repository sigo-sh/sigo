// Routine 的封闭集合取值清单（CONTEXT.md 术语表）：零运行时依赖，经 `.` 门给 mobile 做线上解码。DDL 的 CHECK 与这里逐一对应。

/** 定时触发器的频率（SIGLA-1648 §1.5）。 */
export const SCHEDULE_CADENCES = ["daily", "weekdays", "weekly"] as const;
/**
 * 条件的 kind（SIGLA-1644 的五种 HL 条件 + ADR-0297 的 connector 条件，封闭集合；`ConditionSchema` 的判别值与之逐一对应）。
 */
export const CONDITION_KINDS = [
  "price_cross",
  "liquidation_distance",
  "margin_ratio",
  "funding_rate",
  "position_change",
  "calendar_upcoming",
  "email_received",
] as const;
/** 引用连接的 connector 条件（ADR-0297 §1）：生效看连接授予、读取走 `ConnectorHttp`，不读 HL。 */
export const CONNECTOR_CONDITION_KINDS = ["calendar_upcoming", "email_received"] as const;
/** 日程临近（ADR-0297 §3）：参会人筛选——不限 / 只算有其他参会人的 / 只算没有其他参会人的。 */
export const CALENDAR_ATTENDEE_FILTERS = ["any", "with_others", "alone"] as const;
/** 日程临近一条条件最多看几个日历（ADR-0297 §3）。 */
export const MAX_CALENDARS_PER_CONDITION = 5;
/** 日程临近的提前量上限（分钟，ADR-0297 §3）；下限 = 检查间隔。 */
export const MAX_CALENDAR_LEAD_MIN = 1440;
/** 一次日程临近命中最多带几个日程的 (a)(b) 字段（其余只计入总数）。 */
export const MAX_HIT_EVENTS = 20;
/** 收到邮件（ADR-0297 §4）：发件人白名单 1~20 项，必填（不允许「任何新邮件」）。 */
export const MAX_EMAIL_SENDERS = 20;
/** 白名单里的一项：完整邮箱（`alerts@binance.com`）或域名（`binance.com`，含其子域）。小写、只放标识字符。 */
export const EMAIL_SENDER_PATTERN =
  /^(?:[a-z0-9._%+-]{1,64}@)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
/** 一次收到邮件命中最多带几封的 (a)(b) 字段（其余只计入总数，ADR-0297 §4）。 */
export const MAX_HIT_EMAILS = 20;
/** funding 条件看谁付费：多付 / 空付 / 任一 / 对持仓方向不利。 */
export const FUNDING_SIDES = ["long_pays", "short_pays", "either", "adverse"] as const;
/** 一条条件触发器至多几个条件（任一成立即命中）。 */
export const MAX_CONDITIONS_PER_ROUTINE = 5;
/** 1 小时 funding 绝对值上限 4%（HL funding 封顶 4%/h：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding）。 */
export const MAX_FUNDING_HOURLY_PCT = "4";
/** 条件触发器的检查间隔只开四档（SIGLA-1619）。 */
export const CHECK_INTERVALS_MIN = [5, 15, 30, 60] as const;
/** 检查失败原因码（`routines.last_error`，裁决 1）。 */
export const CHECK_ERRORS = ["rate_limited", "upstream_error"] as const;
export type CheckError = (typeof CHECK_ERRORS)[number];
