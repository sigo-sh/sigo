// 对外写意图与确认卡的线上形状（ADR-0290 §5 §6，SIGLA-2394）。零运行时依赖：服务端建审批时写进 `intent` / `preview`，两壳按它渲染
// 确认卡（不读模型的复述）。

/**
 * 对外写意图：`{ connector, connection, args }`（tool 名即审批的 `action`）。`args` 是按清单 schema 规范化后的入参（已剥掉选连接的
 * `connection` 字段）；参数一变就是另一个意图（意图哈希）。别名可改名，故意图只认连接 id。
 */
export interface ExternalWriteIntent {
  readonly connectorId: string;
  readonly connectionId: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** 卡头的连接标识（ADR-0290 §6「连接别名与外部账号」）：建卡那一刻的快照。 */
export interface ExternalWriteConnectionLabel {
  /** connector 品牌名（`Google Calendar`），不进 i18n。 */
  readonly title: string;
  readonly alias: string;
  /** 外部账号（邮箱）；没有为 null。 */
  readonly externalAccount: string | null;
}

/** Google Calendar 写卡的动作（按 tool 分）。 */
export const CALENDAR_WRITE_ACTIONS = ["create", "update", "delete", "invite"] as const;
export type CalendarWriteAction = (typeof CALENDAR_WRITE_ACTIONS)[number];

/** 建卡时读到的事件（改 / 删 / 邀请）：卡上显示「改的是哪一个」。标题来自对方事件，按纯文本显示。 */
export interface CalendarEventSnapshot {
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly allDay: boolean;
  /** 除所有者外的参会人数。 */
  readonly otherAttendees: number;
}

/** `google_calendar.event` 确认卡的预览（审批 `preview`）。 */
export interface CalendarEventCardWire {
  readonly kind: "google_calendar.event";
  readonly action: CalendarWriteAction;
  readonly connection: ExternalWriteConnectionLabel;
  /** 发出类（邀请）：卡上醒目标「将发给他人，发出后无法撤回」。 */
  readonly send: boolean;
  /** create 为 null。 */
  readonly current: CalendarEventSnapshot | null;
  /** 所有者在卡上可以改的入参字段（清单声明）。 */
  readonly editableFields: readonly string[];
  /**
   * 写进的不是主日历时那个日历的 id（别人可能看得到，卡上标出；SIGLA-2395）；主日历为 null。老卡没有这个键（按 null）。
   */
  readonly calendar?: string | null;
  /**
   * 卡上出「批准并让此 bot 自动执行」（ADR-0290 §6，SIGLA-2395）：自有写、此刻确认方式是 `ask`、本 Run 没污染时为 true。
   * 服务端答卡时按存下的这一位再核，客户端只据它出按钮。老卡没有这个键（按 false）。
   */
  readonly offerAutoOwn?: boolean;
  /** 污染 Run 里的发出卡警示（ADR-0292 §5，只提示不拦）；没有可警示的不带键。 */
  readonly warnings?: ExternalWriteWarnings;
}

/** Notion 写卡的动作（按 tool 分）。 */
export const NOTION_WRITE_ACTIONS = ["create", "update"] as const;
export type NotionWriteAction = (typeof NOTION_WRITE_ACTIONS)[number];

/** `notion.page` 确认卡的预览（SIGLA-2399）：内容取存下的意图入参，这里只放卡头与按钮需要的。 */
export interface NotionPageCardWire {
  readonly kind: "notion.page";
  readonly action: NotionWriteAction;
  readonly connection: ExternalWriteConnectionLabel;
  readonly send: false;
  readonly editableFields: readonly string[];
  /** 同 {@link CalendarEventCardWire.offerAutoOwn}。 */
  readonly offerAutoOwn?: boolean;
}

/** `telegram.message` 确认卡的预览（SIGLA-2400）：正文取存下的意图入参；收件人恒为所有者自己绑定的 Telegram 私聊。 */
export interface TelegramMessageCardWire {
  readonly kind: "telegram.message";
  readonly connection: ExternalWriteConnectionLabel;
  readonly send: false;
  readonly editableFields: readonly string[];
  /** 同 {@link CalendarEventCardWire.offerAutoOwn}。 */
  readonly offerAutoOwn?: boolean;
}

/** Google Drive 写卡的动作（按 tool 分，SIGLA-2401）。 */
export const DRIVE_WRITE_ACTIONS = [
  "create_doc",
  "create_sheet",
  "append_rows",
  "update_range",
] as const;
export type DriveWriteAction = (typeof DRIVE_WRITE_ACTIONS)[number];

/**
 * `google_drive.file` 确认卡的预览（SIGLA-2401）：内容（标题 / markdown / 行）取存下的意图入参，这里放卡头、按钮与「写进哪个文件」。
 * `file` 是建卡时连接文件清单里的那一项（追加 / 改范围才有）：名字来自对方，按纯文本显示；`shared` = 别人也看得到这个文件。
 */
export interface DriveFileCardWire {
  readonly kind: "google_drive.file";
  readonly action: DriveWriteAction;
  readonly connection: ExternalWriteConnectionLabel;
  readonly send: false;
  readonly file: { readonly name: string; readonly shared: boolean } | null;
  readonly editableFields: readonly string[];
  /** 同 {@link CalendarEventCardWire.offerAutoOwn}。 */
  readonly offerAutoOwn?: boolean;
}

/** `gmail.draft` 确认卡的预览（SIGLA-2402）：存草稿是自有写，内容（收件人 / 主题 / 正文）取存下的意图入参。 */
export interface GmailDraftCardWire {
  readonly kind: "gmail.draft";
  readonly connection: ExternalWriteConnectionLabel;
  readonly send: false;
  readonly editableFields: readonly string[];
  /** 同 {@link CalendarEventCardWire.offerAutoOwn}。 */
  readonly offerAutoOwn?: boolean;
}

/** 建发出卡时从 Gmail 读到的草稿（纯文本正文）。主题、正文、附件名来自草稿，按纯文本显示。 */
export interface GmailDraftSnapshot {
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly body: string;
  readonly attachments: readonly string[];
}

/**
 * `gmail.send` 发出卡的预览（SIGLA-2402，ADR-0291 §3.6）：发件账号、收件人 / 抄送 / 密送、主题、正文全文、附件名。卡上显示的是
 * 「草稿快照 ⊕ 意图里已有的覆盖值」；所有者再改的值随批准进意图。`contentHash` 钉住建卡时的草稿：批准时草稿在 Gmail 里被改过即不发。
 * 带附件的草稿不能在卡上改（改了要重写整封邮件，附件会丢），`editableFields` 为空。
 */
export interface GmailSendCardWire {
  readonly kind: "gmail.send";
  readonly connection: ExternalWriteConnectionLabel;
  readonly send: true;
  /** 发件账号（连接的外部账号）。 */
  readonly from: string | null;
  readonly draft: GmailDraftSnapshot;
  readonly contentHash: string;
  readonly editableFields: readonly string[];
  /** 污染 Run 里的发出卡警示（ADR-0292 §5）。 */
  readonly warnings?: ExternalWriteWarnings;
}

/** 自加 MCP tool 的级别（同 `CustomMcpLevel`）。 */
export type McpWriteLevel = "send" | "own" | "read";

/**
 * `mcp.write` 通用确认卡的预览（SIGLA-2405，ADR-0293 §8）：所有者自加 MCP 的发出 / 自有写 / 被参数闸拦下的只读调用，入参取存下的意图
 *（`args`，按 JSON 原样显示），不可编辑。server origin 与 tool 名按纯文本显示。
 */
export interface McpWriteCardWire {
  readonly kind: "mcp.write";
  readonly connection: ExternalWriteConnectionLabel;
  /** server origin（ADR-0293 §2：只显示 origin）。 */
  readonly origin: string;
  /** 清洗后的全名与 server 原名。 */
  readonly tool: string;
  readonly remoteName: string;
  /** `read` = 只读 tool，但参数含来路不明的链接（参数闸 `tainted_mcp_args`，ADR-0293 §6）。 */
  readonly level: McpWriteLevel;
  readonly send: boolean;
  /** 疑似动钱（锁在发出）：卡上标「可能动用资金，Sigla 不会替你自动执行」。 */
  readonly moneyLocked: boolean;
  readonly editableFields: readonly string[];
  readonly offerAutoOwn?: boolean;
  /** 污染 Run 里的警示（参数闸拦下的只读卡里 `unverifiedLinks` 就是那些来路不明的链接）。 */
  readonly warnings?: ExternalWriteWarnings;
}

/**
 * `mcp.result`（SIGLA-2405）：自加 MCP 批准后执行的结论——审批 `result` 的 `objectId` 为 `ok`（server 收下）或 `server_error`（server 收到
 * 但报了 tool 级错误）。server 的原文不带回线程，卡上只显示这一结论。
 */
export const MCP_RESULT_OBJECT_IDS = ["ok", "server_error"] as const;

/** 发出卡的污染警示（ADR-0292 §5）。 */
export interface ExternalWriteWarnings {
  /** 既不是所有者本人账号、也没在所有者亲口发的消息里出现过的收件地址。 */
  readonly newRecipients: readonly string[];
  /** 没在本 Run 污染来源内容或所有者消息里原样出现过的 URL。 */
  readonly unverifiedLinks: readonly string[];
}

/**
 * 对外写的执行结果（审批 `result`，也是回执给模型的那份）：只带对方返回的对象 id（ADR-0290 §5 审计口径），不带正文。
 * - `unresolved`：请求可能已在对方生效但没拿到结果，永不重发，所有者要去对方服务里核对；
 * - `not_granted` / `connection_unavailable` / `needs_scope`：批准那一刻重跑闸没过（授予被降、连接失效、scope 被收回），什么都没发；
 * - `not_allowed`：事件此刻不满足前置（有了别的参会人 / 不再是组织者）；`not_found`：事件已不在；
 * - `connector_unavailable` / `connector_rate_limited`：对方明确没接受（4xx / 限速），什么都没改；
 * - `interrupted`：还没发出就被打断。
 */
export const EXTERNAL_WRITE_FAILURES = [
  "unresolved",
  "not_granted",
  "connection_unavailable",
  "needs_scope",
  "not_allowed",
  "not_found",
  "invalid_input",
  "connector_unavailable",
  "connector_rate_limited",
  "interrupted",
  "internal",
] as const;
export type ExternalWriteFailure = (typeof EXTERNAL_WRITE_FAILURES)[number];

export type ExternalWriteResult =
  | { readonly ok: true; readonly objectId: string }
  | { readonly ok: false; readonly error: ExternalWriteFailure; readonly message: string };
