// Routine「条件」要读的 connector 事实的形状（ADR-0327 规则一：能力 context 之间互不依赖）。
// 这些形状由 routines 声明、由 `apps/bot` 的端口实现（`ConnectorConditionReader`）用 connectors 的读数结构化满足——与 connectors 里同名读数结构兼容，但不引用它。

/** 连接状态（与 connectors 的 `ConnectionStatus` 同值）。 */
export type ConnectorConnectionStatus = "active" | "needs_reauth" | "disconnected";
/** 授予级别（与 connectors 的 `GrantLevel` 同值）。 */
export type ConnectorGrantLevel = "off" | "read" | "write";

/** 条件检查与生效判定读到的一个连接。 */
export interface ConnectorConnectionFact {
  readonly connectionId: string;
  readonly connectorId: string;
  readonly status: ConnectorConnectionStatus;
}

/** 一个连接对某 bot 的授予。 */
export interface ConnectorGrantFact {
  readonly connectionId: string;
  readonly level: ConnectorGrantLevel;
}

/** 「连接」选项（条件表单选连接用）：连接 + 各 bot 的授予；connectors 的 `ConnectionView` 结构兼容。 */
export interface ConnectorChoice {
  readonly connectionId: string;
  readonly connectorId: string;
  readonly status: ConnectorConnectionStatus;
  readonly grants: readonly { readonly botId: string; readonly level: ConnectorGrantLevel }[];
}

/** 日程条件里日历 id 的合法形状（与 Google Calendar 的 calendarId 入参同模式）。 */
export const CALENDAR_ID_PATTERN = /^[A-Za-z0-9._%+#@-]{1,256}$/;

/** Gmail 系统标签（与 connectors 同值）。 */
export type GmailSystemLabel =
  | "INBOX"
  | "UNREAD"
  | "STARRED"
  | "IMPORTANT"
  | "SENT"
  | "DRAFT"
  | "SPAM"
  | "TRASH"
  | "CATEGORY_PERSONAL"
  | "CATEGORY_SOCIAL"
  | "CATEGORY_PROMOTIONS"
  | "CATEGORY_UPDATES"
  | "CATEGORY_FORUMS";

/** 恒不算的标签：垃圾邮件、回收站、自己发出的、草稿。 */
export const EXCLUDED_LABELS: ReadonlySet<GmailSystemLabel> = new Set<GmailSystemLabel>([
  "SPAM",
  "TRASH",
  "SENT",
  "DRAFT",
]);

/** 一个日程在本拍的读数。 */
export interface CalendarEventReading {
  readonly eventId: string;
  readonly calendarId: string;
  readonly status: "confirmed" | "tentative" | "cancelled";
  /** 定时事件是带偏移的时刻，全天事件是日期（`YYYY-MM-DD`）。 */
  readonly start: string;
  readonly end: string;
  readonly allDay: boolean;
  readonly organizerIsSelf: boolean;
  readonly selfResponse: "needsAction" | "declined" | "tentative" | "accepted" | null;
  /** 参会人数（不含会议室等资源，含本人）。 */
  readonly attendeeCount: number;
}

/** 一封新邮件在本拍的读数。 */
export interface EmailMessageReading {
  readonly messageId: string;
  readonly threadId: string;
  readonly historyId: string;
  readonly date: string;
  readonly from: string | null;
  readonly labels: readonly GmailSystemLabel[];
  readonly dkim: "pass" | "fail" | "none";
  readonly spf: "pass" | "fail" | "none";
  readonly dkimPassDomains: readonly string[];
}

/** 一个连接在本拍读到的邮箱增量。 */
export interface MailboxReading {
  readonly dataTime: string;
  /** 本拍增量从哪个 historyId 起读（不含）；null = 没读增量（只取了当前游标，或起点已失效）。 */
  readonly from: string | null;
  /** 读到哪里（含）：之后各条件的游标。 */
  readonly through: string;
  readonly messages: readonly EmailMessageReading[];
}

/** Gmail 消息 / 线程 id 的合法形状。 */
export const GMAIL_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;
/** Gmail 的 DKIM / SPF 判定取值。 */
export const GMAIL_AUTH_RESULTS = ["pass", "fail", "none"] as const;
/** Gmail 系统标签取值（与 {@link GmailSystemLabel} 同序）。 */
export const GMAIL_SYSTEM_LABELS = [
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
] as const;
/** 日程参会人响应取值。 */
export const RESPONSE_STATUSES = ["needsAction", "declined", "tentative", "accepted"] as const;
