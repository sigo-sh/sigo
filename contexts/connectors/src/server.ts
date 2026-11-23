// @sigla/connectors 的 `/server` 门（Worker 壳与核心的服务端代码，无 React）：`/shell` 的超集 + 用例、仓储、清单、迁移集。
export {
  CONNECTION_STATUSES,
  DEFAULT_HL_GRANT,
  DEFAULT_WRITE_MODE,
  GRANT_LEVELS,
  HL_CONNECTION_ID,
  isBuiltinConnection,
  isGrantLevel,
  isGrantUpgrade,
  scopesCover,
  WRITE_MODES,
} from "./domain/connections/connection";
export type { ConnectionStatus, GrantLevel, WriteMode } from "./domain/connections/connection";
export type {
  ConnectionGrantView,
  ConnectionView,
  ConnectionsView,
  GrantNeedsAuthorizationView,
} from "./domain/connections/connectionProtocol";
export { connectorGrantsOf } from "./domain/connections/connectorGrants";
export { initialGrantsForNewBot } from "./domain/connections/connection";
export type { Connection, ConnectionGrant } from "./domain/connections/connection";
export {
  SetConnectionGrantRequestSchema,
  toConnectionsView,
} from "./application/connections/connectionWire";
export type { SetConnectionGrantRequest } from "./application/connections/connectionWire";
export {
  AuthorizeConnectionRequestSchema,
  ConfirmConnectionRequestSchema,
  LinkConnectionRequestSchema,
  type LinkConnectionRequest,
  RenameConnectionRequestSchema,
  ReviewConnectionDraftRequestSchema,
  StartDrivePickerRequestSchema,
  type AuthorizeConnectionRequest,
  type ConfirmConnectionRequest,
} from "./application/connections/connectionWire";
// —— 连接授权与外部服务 connector（SIGLA-2391）——
export {
  CONNECT_CLIENTS,
  CONNECTION_DRAFT_TTL_MS,
  connectionDraftFrameOf,
  CONNECT_COMPLETION_PARAM,
  appConnectReturnUrl,
  MAX_CONNECTIONS_PER_CONNECTOR,
} from "./domain/connections/connectionDraft";
export type {
  AuthorizeConnectionView,
  ConnectClient,
  ConnectionDraftView,
  ConnectorCatalogEntryView,
  LinkConnectionView,
} from "./domain/connections/connectionDraft";
export {
  ConnectionAuthorizationService,
  type CompleteAuthorizationResult,
  type ConfirmConnectionResult,
  type OAuthProviderAdapter,
  type StartAuthorizationResult,
} from "./application/connections/connectionAuthorization";
export { ConnectionCredentialStore } from "./application/connectors/connectionCredentialStore";
export {
  chooseConnection,
  CONNECTION_INPUT_FIELD,
  grantedConnections,
  oauthProviderFor,
  connectorHttpFor,
  driveApiFor,
  gmailApiFor,
  runServiceConnectorTool,
  withoutConnectionField,
  type ConnectorEnvironment,
  type McpConnectorConfig,
  type ServiceToolResult,
} from "./application/connectors/serviceConnectorTools";
// —— 云电脑连接代理（ADR-0300 §2，SIGLA-2407）——
export {
  ConnectorProxy,
  newConnectorProxyExecId,
  type ConnectorProxyBinding,
  type ConnectorProxyLease,
  type ConnectorProxyResponse,
  type ConnectorProxyUsage,
} from "./application/connectors/connectorProxy";
export {
  CONNECTOR_PROXY_EXEC_HEADER,
  CONNECTOR_PROXY_HOST,
  CONNECTOR_PROXY_MAX_BODY_BYTES,
  CONNECTOR_PROXY_MAX_IN_FLIGHT,
  CONNECTOR_PROXY_ROUTES,
  connectorProxyEligible,
  connectorProxyFailure,
  connectorProxyTools,
  type ConnectorProxyTool,
} from "./domain/connectors/connectorProxy";
// —— 远端 MCP（SIGLA-2399）——
export { McpSession, McpSessionPool } from "./application/connectors/mcp/mcpSessions";
export {
  mcpOverlayDrift,
  mcpToolSchemaHash,
  type McpOverlayDrift,
} from "./domain/connectors/mcp/mcpTools";
export {
  CLIENT_METADATA_PATH,
  resolveMcpEndpoints,
} from "./infrastructure/connectors/mcp/mcpOAuth";
// —— 所有者自加的远端 MCP（SIGLA-2405，ADR-0293）——
export {
  CustomMcpService,
  type CustomMcpAuthorizeFailure,
  type CustomMcpResult,
  type CustomMcpRuntime,
} from "./application/connectors/custom-mcp/customMcpService";
export {
  CustomMcpAuthorizeRequestSchema,
  CustomMcpKeepRequestSchema,
  CustomMcpOverlayRequestSchema,
  CustomMcpProbeRequestSchema,
  CustomMcpRefreezeRequestSchema,
  CustomMcpSaveRequestSchema,
} from "./application/connectors/custom-mcp/customMcpWire";
export {
  customMcpFetch,
  CustomMcpSession,
  probeCustomMcp,
} from "./application/connectors/custom-mcp/customMcpClient";
export {
  customMcpWriteAdapter,
  parseCustomMcpArgs,
  runCustomMcpRead,
} from "./application/connectors/custom-mcp/customMcpCalls";
export {
  CUSTOM_MCP_FEATURE_KEY,
  CUSTOM_MCP_FREE_MAX,
  CUSTOM_MCP_OAUTH_DRAFT_CONNECTOR,
  customMcpServerLimit,
  isCustomMcpConnectorId,
  isCustomMcpToolName,
  parseCustomMcpUrl,
} from "./domain/connectors/custom-mcp/customMcp";
export { customMcpManifest, mcpArgsGate } from "./domain/connectors/custom-mcp/customMcpManifest";
export type {
  CustomMcpAuthorizeRequest,
  CustomMcpOverlayRequest,
  CustomMcpProbeRequest,
  CustomMcpProbeView,
  CustomMcpRefreezeRequest,
  CustomMcpRefreshView,
  CustomMcpSaveRequest,
  CustomMcpServersView,
  CustomMcpServerView,
} from "./domain/connectors/custom-mcp/customMcpProtocol";
export { customMcpConfigOf, type CustomMcpConfig } from "./domain/connectors/connectorConfig";
export type { StoredMcpServer } from "./infrastructure/sqlite/repositories/connections/CustomMcpRepository";
export { NOTION_CONNECTOR } from "./domain/connectors/notion/notionConnector";
export {
  NOTION_MCP_ISSUER,
  NOTION_MCP_OVERLAY,
  NOTION_MCP_SERVER_URL,
} from "./domain/connectors/notion/notionOverlay";
export {
  NOTION_CONNECTOR_ID,
  NOTION_TOOL_NAMES,
  NOTION_WRITE_TOOL_NAMES,
} from "./domain/connectors/notion/notionTools";
export {
  calendarWriteAdapter,
  notionWriteAdapter,
  telegramWriteAdapter,
  type ExternalWriteAdapter,
} from "./application/connectors/externalWriteAdapters";
// —— Google Drive（drive.file + Picker，SIGLA-2401）——
export { GOOGLE_DRIVE_CONNECTOR } from "./domain/connectors/google-drive/googleDriveConnector";
export {
  driveFileKindOf,
  GOOGLE_DRIVE_CONNECTOR_ID,
  GOOGLE_DRIVE_TOOL_NAMES,
  GOOGLE_DRIVE_WRITE_TOOL_NAMES,
} from "./domain/connectors/google-drive/googleDriveTools";
export { driveWriteAdapter } from "./application/connectors/google-drive/googleDriveWrites";
export {
  DRIVE_PICK_MAX,
  DRIVE_PICKER_PATH,
  DrivePickerService,
  drivePickerUrl,
  parseDrivePickerTicket,
  type CompletePickerResult,
  type OpenedPicker,
  type StartPickerResult,
} from "./application/connectors/google-drive/drivePicker";
// —— Gmail（带发布闸，SIGLA-2402）——
export { GMAIL_CONNECTOR } from "./domain/connectors/gmail/gmailConnector";
export {
  GMAIL_CONNECTOR_ID,
  GMAIL_TOOL_NAMES,
  GMAIL_WRITE_TOOL_NAMES,
} from "./domain/connectors/gmail/gmailTools";
export { gmailWriteAdapter } from "./application/connectors/gmail/gmailWrites";
// —— 发布闸 / 紧急关停（ADR-0291 §3.6 / ADR-0298 §3，SIGLA-2402）——
export {
  closedConnectorsOf,
  releaseGatesOf,
  type ReleaseGates,
} from "./domain/connectors/releaseGate";
// —— Telegram（account_link，SIGLA-2400）——
export { TELEGRAM_CONNECTOR } from "./domain/connectors/telegram/telegramConnector";
export {
  parseTelegramStart,
  parseTelegramStopCallback,
  telegramAccountLabel,
  TELEGRAM_CONNECTOR_ID,
  TELEGRAM_MESSAGE_MAX,
  TELEGRAM_TOOL_NAMES,
  TELEGRAM_WRITE_TOOL_NAMES,
  telegramStopCallbackData,
} from "./domain/connectors/telegram/telegramTools";
export {
  CHANNEL_RATE_LIMIT_RETRY,
  resolveTelegramApiBase,
  TELEGRAM_BOT_USERNAME_PATTERN,
  TelegramBotApi,
  type TelegramBotConfig,
  type TelegramDraftOutcome,
} from "./infrastructure/connectors/telegram/telegramBotApi";
export {
  ConnectionLinkService,
  newLinkNonce,
  type CompleteLinkResult,
  type StartLinkResult,
} from "./application/connections/connectionLink";
// —— 对外写管线（SIGLA-2394）——
export {
  ExternalWriteService,
  isExternalWriteTool,
  type ExternalWriteDeps,
  type ExternalWriteRequestResult,
} from "./application/connectors/externalWrites";
export type { ExternalWriteIntent, ExternalWriteResult } from "./domain/connectors/externalWrite";
export { TokenBucket, type RateLimiter } from "./application/connectors/connectorHttp";
export {
  autoOwnWriteLimitsOf,
  connectorRateLimitOf,
  DEFAULT_CONNECTOR_RATE_LIMIT,
  maxConnectionsOf,
  type AutoOwnWriteLimits,
  type ConnectorRateLimit,
} from "./domain/connectors/connectorConfig";
export {
  checkEgress,
  type EgressPolicy,
  type EgressVerdict,
} from "./domain/connectors/egressPolicy";
export {
  GOOGLE_CALENDAR_CONNECTOR,
  GOOGLE_CALENDAR_READ_SCOPES,
  GOOGLE_CALENDAR_WRITE_SCOPES,
} from "./domain/connectors/google-calendar/googleCalendarConnector";
export {
  GOOGLE_CALENDAR_TOOL_NAMES,
  GOOGLE_CALENDAR_WRITE_TOOL_NAMES,
} from "./domain/connectors/google-calendar/googleCalendarTools";
export {
  GOOGLE_ENDPOINTS,
  resolveGoogleEndpoints,
  type GoogleEndpoints,
  type GoogleOAuthClientConfig,
  type GooglePickerConfig,
} from "./infrastructure/connectors/google/googleOAuth";
export {
  deriveConnectStateKey,
  openConnectOAuthState,
  sealConnectOAuthState,
  type ConnectOAuthState,
  type OpenedConnectOAuthState,
} from "./infrastructure/crypto/connectOAuthState";
export { contentProvenanceOf } from "./domain/connectors/contentProvenance";
export { stringsIn, type ContentProvenance } from "./domain/connectors/inertContent";
// 日程临近（ADR-0297，SIGLA-2403）：条件拉取的读（不经模型 / 不计每日调用上限）与判定
export { readUpcomingEvents } from "./application/connectors/google-calendar/googleCalendarReads";
// 收到邮件（ADR-0297 §4，SIGLA-2404）：Gmail 增量拉取（不经模型 / 不计每日调用上限）与判定
export { readMailboxDelta } from "./application/connectors/gmail/gmailReads";
// 提议升连接授予（SIGLA-2396，ADR-0290 §4 / ADR-0292 §7）：建卡时合成意图、批准时执行、污染 Run 里放宽权限的提议直接拒
export {
  connectionGrantAppliedResult,
  connectionGrantIntentErrorMessage,
  connectionGrantIntentOf,
  ConnectionGrantIntentSchema,
  connectionGrantRejectedResult,
  ProposeConnectionGrantInputSchema,
  TAINTED_WIDENING_MESSAGE,
} from "./domain/tools/core/connectionGrantTool";
export type {
  ConnectionGrantIntent,
  ProposeConnectionGrantInput,
} from "./domain/tools/core/connectionGrantTool";
export {
  applyConnectionGrantProposal,
  connectionGrantNeedsAuthorization,
} from "./application/connections/connectionGrantProposals";
// connector 内容留存与连接审计（SIGLA-2398，ADR-0299）
export { grantChanged, type ConnectionGrantChange } from "./domain/connections/connectionAudit";
export {
  connectorContentTtlMs,
  contentExpiredText,
  contentRemovedText,
  redactConnectorInput,
  redactConnectorOutput,
  redactConnectorToolParts,
  taintSourcesIdOnly,
} from "./domain/connectors/contentRetention";
export { CONTENT_CONNECTOR_IDS, isContentConnectorTool } from "./domain/connectors/replicaContent";
export {
  connectorRetentionConfigOf,
  type ConnectorRetentionConfig,
} from "./domain/connectors/connectorConfig";
export { connectorLogLine, CONNECTOR_LOG_FIELDS } from "./domain/connectors/connectorLog";

// —— 自有表与仓储（`conn_` 前缀，ADR-0327 §4）：核心的组合根并进自己的库 ——
export { CONNECTORS_MIGRATIONS } from "./infrastructure/sqlite/migrationSets";
export {
  createConnectorsRepositories,
  openConnectorsDatabase,
  type ConnectorsDatabaseOptions,
  type ConnectorsDb,
  type ConnectorsRepositories,
} from "./infrastructure/sqlite/connectorsDatabase";
export type { ConnectionRepository } from "./infrastructure/sqlite/repositories/connections/ConnectionRepository";
export type { ConnectionDraftRepository } from "./infrastructure/sqlite/repositories/connections/ConnectionDraftRepository";
export type { ConnectionSecretRepository } from "./infrastructure/sqlite/repositories/connections/ConnectionSecretRepository";
export type { ConnectorToolCallRepository } from "./infrastructure/sqlite/repositories/connections/ConnectorToolCallRepository";
export type { CustomMcpRepository } from "./infrastructure/sqlite/repositories/connections/CustomMcpRepository";
export type { DriveFileRepository } from "./infrastructure/sqlite/repositories/connections/DriveFileRepository";
export type { ExternalWriteExecutionRepository } from "./infrastructure/sqlite/repositories/connections/ExternalWriteExecutionRepository";
export type { McpClientRegistrationRepository } from "./infrastructure/sqlite/repositories/connections/McpClientRegistrationRepository";
export type { McpOAuthPendingRepository } from "./infrastructure/sqlite/repositories/connections/McpOAuthPendingRepository";

// —— 宿主端口（ADR-0327 规则一）：核心 / 组合根实现并注入 ——
export type {
  ConnectorApprovalFacts,
  ConnectorApprovalReadPort,
  ConnectorAuditPort,
  ConnectorAuditStage,
  ConnectorBotDirectoryPort,
  ExternalWriteApprovalPort,
  ExternalWriteApprovalRequest,
  ExternalWriteReasonCode,
} from "./domain/connectorsHostPorts";
export { skillsInContextAudit } from "./domain/skillInContext";

// —— 对外写：事实扩展（装配期校验）与审批种类声明 ——
export {
  EXTERNAL_WRITE_FACTS_EXTENSION,
  ExternalWriteClassSchema,
  externalWriteFactsOf,
  TaintedAutoSchema,
  type ExternalWriteClass,
  type ExternalWriteExt,
  type TaintedAuto,
} from "./domain/tools/externalWriteFacts";
export {
  EXTERNAL_WRITE_APPROVAL_TTL_MS,
  externalWriteApprovalKindSpec,
} from "./domain/externalWriteApprovalKind";
export {
  nextExternalWriteExecution,
  type ExternalWriteExecution,
  type ExternalWriteExecutionEvent,
  type ExternalWriteExecutionStatus,
} from "./domain/entities/externalWriteExecution";
export {
  CONNECTION_GRANT_REJECTIONS,
  PROPOSE_CONNECTION_GRANT_TOOL,
  type ConnectionGrantProposalResult,
  type ConnectionGrantRejection,
} from "./domain/connections/connectionGrantProtocol";

// —— 卡片 kind 登记（注册表装配用）——
export { CUSTOM_MCP_CARD_KIND_REGISTRATION } from "./domain/connectors/custom-mcp/customMcpManifest";
export { GMAIL_CARD_KINDS } from "./domain/connectors/gmail/gmailConnector";
export { GOOGLE_CALENDAR_CARD_KINDS } from "./domain/connectors/google-calendar/googleCalendarConnector";
export { GOOGLE_DRIVE_CARD_KINDS } from "./domain/connectors/google-drive/googleDriveConnector";
export { NOTION_CARD_KINDS } from "./domain/connectors/notion/notionConnector";
export { TELEGRAM_CARD_KINDS } from "./domain/connectors/telegram/telegramConnector";
export type { TelegramEntity } from "./infrastructure/connectors/telegram/telegramBotApi";

export { addConnectorCall, unwrapForScript } from "./domain/connectors/connectorProxy";
export {
  DEFAULT_MONEY_LOCK_RULES,
  reviewMcpTools,
} from "./domain/connectors/custom-mcp/customMcpReview";

// `propose_connection_grant` 的 tool 契约与并回核心包的位置（SIG-234 退出核心 `CORE_TOOL_PACK`）
export {
  CONNECTION_GRANT_TOOL,
  insertConnectionGrantTool,
} from "./domain/tools/core/connectionGrantToolPack";
export {
  CONNECTOR_THREAD_CARD_KINDS,
  type ConnectorThreadCard,
} from "./domain/cards/connectorThreadCards";

// Worker 用到、原经 `/shell` 转出的（SIG-51：`/server` 不再整门转出 `/shell`，按需显式列）
export { connectionGrantWidens } from "./domain/tools/core/connectionGrantTool";

// Worker 用到、原经 `/shell` 转出的（SIG-51：`/server` 不再整门转出 `/shell`，按需显式列）
export { type CalendarEventReading } from "./domain/connectors/google-calendar/calendarReadings";
export { type MailboxReading } from "./domain/connectors/gmail/gmailReadings";

// Worker 用到、原经 `/shell` 转出的（SIG-51：`/server` 不再整门转出 `/shell`，按需显式列）
export { telegramStartPayload } from "./domain/connectors/telegram/telegramTools";
