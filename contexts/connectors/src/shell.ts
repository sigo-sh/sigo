// @sigla/connectors 的 `/shell` 门（两壳的非渲染代码，无 React 渲染器）。
export { driveFileApprovalsOf } from "./application/client/connectors/driveFileApprovalModel";
export { calendarEventApprovalsOf } from "./application/client/connectors/externalWriteApprovalModel";
export {
  gmailApprovalsOf,
  gmailEditedFields,
} from "./application/client/connectors/gmailApprovalModel";
export { mcpWriteApprovalsOf } from "./application/client/connectors/mcpWriteApprovalModel";
export { notionPageApprovalsOf } from "./application/client/connectors/notionPageApprovalModel";
export { telegramMessageApprovalsOf } from "./application/client/connectors/telegramMessageApprovalModel";
export {
  CONNECTION_ALIAS_PATTERN,
  GRANT_LEVELS,
  WRITE_MODES,
  isGrantLevel,
  isWriteMode,
} from "./domain/connections/connection";
export {
  CONNECT_DONE_CHANNEL,
  appConnectReturnUrl,
  completionCodeOf,
  decodeConnectDoneMessage,
} from "./domain/connections/connectionDraft";
export {
  attentionCount,
  connectionGroups,
  connectionLabel,
  needsAttention,
} from "./domain/connections/connectionProtocol";
export {
  CUSTOM_MCP_LEVELS,
  CUSTOM_MCP_NOTE_MAX,
  CUSTOM_MCP_SLUG_PATTERN,
  customMcpToolNameFor,
  isCustomMcpConnectorId,
} from "./domain/connectors/custom-mcp/customMcp";
export { enabledToolCount, toolSettingsDiff } from "./domain/connectors/custom-mcp/customMcpDraft";
export { TELEGRAM_CONNECTOR_ID } from "./domain/connectors/telegram/telegramTools";
export { customMcpFailureOf } from "./infrastructure/client/customMcpApi";

// —— bot 核心（线程副本、线上 wire 解码、同步）要读的纯函数 / 常量 ——
export {
  CONNECTION_DRAFT_FRAME,
  decodeConnectionDraftFrame,
  type ConnectionDraftFrame,
} from "./domain/connections/connectionDraft";
export {
  decodeConnectionGrantPermissionCard,
  decodeConnectionReconnectCard,
} from "./domain/connections/connectionCards";
export { decodeDriveRequestFilesCard } from "./domain/connectors/google-drive/driveCards";
export {
  GMAIL_AUTH_RESULTS,
  GMAIL_ID_PATTERN,
  GMAIL_SYSTEM_LABELS,
  type GmailAuthResult,
  type GmailSystemLabel,
} from "./domain/connectors/gmail/gmailTools";
export {
  parseTelegramStart,
  parseTelegramStopCallback,
  telegramAccountLabel,
  telegramStartPayload,
} from "./domain/connectors/telegram/telegramTools";
export {
  STRIPPED_REPLICA_VERSION,
  withoutConnectorContent,
} from "./domain/connectors/replicaContent";
export {
  connectionGrantWidens,
  PROPOSE_CONNECTION_GRANT_DESCRIPTION,
} from "./domain/tools/core/connectionGrantTool";
export { refreshAfterConnectionDraftPush } from "./headless/hooks/connections/connectionKeys";
export {
  EXCLUDED_LABELS,
  type EmailMessageReading,
  type MailboxReading,
} from "./domain/connectors/gmail/gmailReadings";
export type { CalendarEventReading } from "./domain/connectors/google-calendar/calendarReadings";
export {
  CALENDAR_ID_PATTERN,
  RESPONSE_STATUSES,
} from "./domain/connectors/google-calendar/googleCalendarTools";
export type { ProposedConnectionGrant } from "./domain/connections/connectionGrantProtocol";
export type {
  ConnectionGrantPermissionCard,
  ConnectionReconnectCard,
} from "./domain/connections/connectionCards";
export type { DriveRequestFilesCard } from "./domain/connectors/google-drive/driveCards";
export {
  ConnectorsApiError,
  type ConnectorsApiFailure,
} from "./infrastructure/client/connectorsApi";

// 升连接授予确认卡 + 回执卡的读模型（SIG-234 从核心迁来）
export {
  connectionGrantProposalsOf,
  connectionGrantReceiptCardsOf,
} from "./application/client/connectors/connectionGrantProposalModel";

// connectors 出的线程卡片登记（SIG-234：两壳按 kind 分派）
export { CONNECTOR_THREAD_CARD_KINDS } from "./domain/cards/connectorThreadCards";
