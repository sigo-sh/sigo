// @sigla/connectors 的 `.` 门（两壳）：连接管理 hook、连接 / Connector / 自加 MCP 的类型与确认卡读模型。出生即满足 ADR-0323 §5（只导出类型、`use*`、`*RuntimeSlot`）。
export type { ConnectionStatus, GrantLevel, WriteMode } from "./domain/connections/connection";
export type {
  ConnectionFileView,
  ConnectionGroupView,
  ConnectionGrantView,
  ConnectionView,
  ConnectionsView,
  GrantNeedsAuthorizationView,
} from "./domain/connections/connectionProtocol";
export type {
  ConnectionGrantPermissionCard,
  ConnectionReconnectCard,
} from "./domain/connections/connectionCards";
export type { DriveRequestFilesCard } from "./domain/connectors/google-drive/driveCards";
/** 对外写确认卡（SIGLA-2394，ADR-0290 §6）：Google Calendar 的建 / 改 / 删事件与邀请共用一张 `google_calendar.event` 卡。 */
export type {
  CalendarEditableField,
  CalendarEventApprovalCard,
  CalendarWriteArgs,
  ExternalWriteCardStatus,
  ExternalWriteOutcome,
} from "./application/client/connectors/externalWriteApprovalModel";
export type {
  CalendarEventSnapshot,
  CalendarWriteAction,
  DriveWriteAction,
  ExternalWriteConnectionLabel,
  ExternalWriteFailure,
} from "./domain/connectors/externalWrite";
/** Notion 写确认卡（SIGLA-2399）：建页 / 改页共用一张 `notion.page` 卡。 */
export type {
  NotionEditableField,
  NotionPageApprovalCard,
  NotionWriteArgs,
} from "./application/client/connectors/notionPageApprovalModel";
/** 自加 MCP 通用确认卡（SIGLA-2405）：发出 / 自有写 / 参数闸拦下的只读共用一张 `mcp.write` 卡，不可编辑。 */
export type { McpWriteApprovalCard } from "./application/client/connectors/mcpWriteApprovalModel";
export type { McpWriteLevel } from "./domain/connectors/externalWrite";
/** 所有者自加的远端 MCP（SIGLA-2405，ADR-0293）：添加 / 复核页的常量、校验与线上形状。 */
export type {
  CustomMcpAuth,
  CustomMcpLevel,
  CustomMcpStatus,
  CustomMcpUrlError,
} from "./domain/connectors/custom-mcp/customMcp";
export type { CustomMcpToolDraft } from "./domain/connectors/custom-mcp/customMcpDraft";
export type {
  CustomMcpFailure,
  CustomMcpProbeView,
  CustomMcpRefreshView,
  CustomMcpServerSummaryView,
  CustomMcpServersView,
  CustomMcpServerView,
  CustomMcpToolView,
} from "./domain/connectors/custom-mcp/customMcpProtocol";
/** Google Drive 写确认卡（SIGLA-2401）：建 Doc / 建 Sheet / 追加行 / 改范围共用一张 `google_drive.file` 卡。 */
export type {
  DriveCell,
  DriveEditableField,
  DriveFileApprovalCard,
  DriveFileArgs,
} from "./application/client/connectors/driveFileApprovalModel";
/** Telegram connector id：连接页按它出对话说明与 ADR-0306 §11 披露（SIGLA-2475）。 */
/** Telegram 发消息确认卡（SIGLA-2400）：`telegram.message`，收件人恒为所有者自己。 */
export type {
  TelegramEditableField,
  TelegramMessageApprovalCard,
  TelegramMessageArgs,
} from "./application/client/connectors/telegramMessageApprovalModel";
/** Gmail 确认卡（SIGLA-2402）：`gmail.draft` 存草稿 / `gmail.send` 发草稿（全文、可改收件人 / 主题 / 正文）。 */
export type {
  GmailApprovalCard,
  GmailEditableField,
  GmailEmail,
} from "./application/client/connectors/gmailApprovalModel";
export {
  useConnections,
  useDisconnectConnection,
  useRenameConnection,
  useSetConnectionGrant,
} from "./headless/hooks/connections/useConnections";
export type { SetConnectionGrantInput } from "./headless/hooks/connections/useConnections";
export {
  useCustomMcpDiff,
  useCustomMcpServer,
  useCustomMcpServers,
  useKeepCustomMcp,
  useProbeCustomMcp,
  useRefreezeCustomMcp,
  useRefreshCustomMcp,
  useSaveCustomMcp,
  useUpdateCustomMcp,
} from "./headless/hooks/connections/useCustomMcp";
export { useConnectionGrantApproval } from "./headless/hooks/connections/useConnectionGrantApproval";
export {
  useConnectConnector,
  useConnectorCatalog,
} from "./headless/hooks/connections/useConnectConnector";
export type {
  ConnectAliasError,
  ConnectAuthExternalPort,
  ConnectAuthPopupPort,
  ConnectAuthPort,
  ConnectAuthSessionPort,
  ConnectAuthSessionResult,
  ConnectAuthWindow,
  ConnectPhase,
} from "./headless/hooks/connections/useConnectConnector";
export { useLinkConnection } from "./headless/hooks/connections/useLinkConnection";
export {
  useDriveFilePicker,
  useRemoveDriveFile,
} from "./headless/hooks/connections/useDriveFilePicker";
export type { DrivePickerPhase } from "./headless/hooks/connections/useDriveFilePicker";
export type { LinkPhase } from "./headless/hooks/connections/useLinkConnection";
export type {
  ConnectClient,
  ConnectionDraftFailure,
  ConnectMethod,
  ConnectorCatalogEntryView,
  LinkConnectionView,
} from "./domain/connections/connectionDraft";
export type { ProposedConnectionGrant } from "./domain/connections/connectionGrantProtocol";

// —— 运行时注入（壳装配）：所有者会话读取口 ——
export { connectorsRuntimeSlot } from "./headless/providers/connectorsRuntimeSlot";
export type {
  ConnectorsRuntime,
  ConnectorsVisibility,
  OwnerSessionRef,
} from "./infrastructure/client/connectorsRuntime";

// 升连接授予确认卡 + 回执卡的读模型类型（SIG-234 从核心迁来）
export type {
  ConnectionGrantProposalCard,
  ConnectionGrantReceiptCard,
} from "./application/client/connectors/connectionGrantProposalModel";
export type { ConnectionGrantRejection } from "./domain/connections/connectionGrantProtocol";
export type { ConnectorThreadCard } from "./domain/cards/connectorThreadCards";
export { useConnectionDraftSideFrame } from "./headless/hooks/connections/useConnectionDraftSideFrame";
