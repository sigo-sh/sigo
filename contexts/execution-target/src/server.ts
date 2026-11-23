export type {
  AddComputerArtifactInput,
  ComputerArtifact,
} from "./infrastructure/sqlite/repositories/ComputerArtifactRepository";

// —— 云电脑（SIGLA-2196，ADR-0254 / 0257）：`computer` 包、`computer__exec` 用例（经 `ComputerMachine` 端口）、权益门与测试桥 ——
export {
  COMPUTER_GATE,
  COMPUTER_TOOL_NAMES,
  COMPUTER_TOOL_PACK,
} from "./domain/tools/computer/computerToolPack";
export type { ComputerToolName } from "./domain/tools/computer/computerToolPack";
export { COMPUTER_IMAGE } from "./domain/tools/computer/computerImage";
export { COMPUTER_EXEC_TOOL } from "./domain/tools/computer/computerExec";
export type { ComputerExecResult } from "./domain/tools/computer/computerExec";
// 文件工具与完整日志（SIGLA-2200，ADR-0257 §1 §4 §5）
export {
  COMPUTER_EDIT_FILE_TOOL,
  COMPUTER_LOG_KEEP,
  COMPUTER_READ_FILE_TOOL,
  COMPUTER_READ_MAX_BYTES,
  COMPUTER_WRITE_FILE_TOOL,
  COMPUTER_WORKSPACE_LIMIT_BYTES,
} from "./domain/tools/computer/computerFiles";
export type {
  ComputerEditFileResult,
  ComputerReadFileResult,
  ComputerWriteFileResult,
} from "./domain/tools/computer/computerFiles";
// 产物与上传（SIGLA-2203，ADR-0257 §8）：导出 tool、类型清单、R2 键与卡片形状
export {
  COMPUTER_ARTIFACTS_PER_RUN,
  COMPUTER_ARTIFACT_EXTENSIONS,
  COMPUTER_ARTIFACT_MAX_BYTES,
  COMPUTER_EXPORT_ARTIFACT_TOOL,
  computerArtifactKey,
} from "./domain/tools/computer/computerArtifact";
export type {
  ComputerArtifactCard,
  ComputerExportArtifactResult,
} from "./domain/tools/computer/computerArtifact";
// 上传（SIGLA-2204，ADR-0257 §8）：路径规则、R2 暂存键与请求 / 结局
export {
  COMPUTER_UPLOAD_DIR,
  computerUploadFileNameOf,
  computerUploadPath,
  computerUploadStagedPathOf,
  computerUploadStagingKey,
  computerUploadStagingPrefix,
  uploadFileName,
} from "./domain/tools/computer/computerUploads";
export type {
  ComputerUploadRequest,
  ComputerUploadResult,
} from "./domain/tools/computer/computerUploads";
export type { ComputerToolErrorCode } from "./domain/tools/computer/computerErrors";
export { computerToolError, restrictedContentError } from "./domain/tools/computer/computerErrors";
export { computerEntitled } from "./domain/calculators/computer/computerEntitlement";
export { ComputerController } from "./application/computer/ComputerController";
export type {
  ComputerControllerDeps,
  ComputerEditFileRequest,
  ComputerExecRequest,
  ComputerExportArtifactRequest,
  ComputerReadFileRequest,
  ComputerWriteFileRequest,
} from "./application/computer/ComputerController";
export type { ComputerStateStore, ComputerStatus } from "./application/computer/ComputerLifecycle";
// 产物写 R2 的去向（`BotComputer` 装配）
export type {
  ComputerArtifactUpload,
  ComputerSubmitArtifact,
} from "./application/computer/ComputerController";
export type {
  ComputerFileExportRequest,
  ComputerFileExportResult,
  ComputerFileReadRequest,
  ComputerFileReadResult,
  ComputerFileSink,
  ComputerFileStat,
  ComputerFileTextResult,
  ComputerMachine,
  ComputerMachineExecRequest,
  ComputerMachineExecResult,
  ComputerMachineStartOptions,
} from "./application/computer/computerMachine";
// 待机与恢复（SIGLA-2199，ADR-0254 §3 §4）
export {
  COMPUTER_KEEPALIVE_MS,
  COMPUTER_REBUILD_REASONS,
} from "./domain/calculators/computer/computerStandby";
export type {
  ComputerRebuildReason,
  ComputerSavedState,
  ComputerWorkspaceBackup,
} from "./domain/calculators/computer/computerStandby";
// 计量（SIGLA-2201，ADR-0255 §2）
export {
  COMPUTER_STANDARD_1_USD_PER_SECOND,
  computerRunCostUsd,
} from "./domain/calculators/computer/computerMetering";
export type { ComputerUsageSettlement } from "./domain/calculators/computer/computerMetering";
export { BridgeComputerMachine } from "./infrastructure/computer/computerMachineBridge";
export type { ComputerBridgeBinding } from "./infrastructure/computer/computerMachineBridge";
export {
  COMPUTER_LIVE_FRAME_MAX_CHARS,
  COMPUTER_OUTPUT_FRAME,
  computerOutputFrameOf,
  COMPUTER_STATUS_FRAME,
  computerStatusFrameOf,
  decodeComputerOutputFrame,
  decodeComputerStatusFrame,
} from "./domain/value-objects/computer/computerOutputProtocol";
export type {
  ComputerMachineStatus,
  ComputerOutputChunk,
  ComputerOutputFrame,
  ComputerStatusFrame,
} from "./domain/value-objects/computer/computerOutputProtocol";
// 云电脑设置视图（SIGLA-2206，规格 §9.5）：状态 + 最近一次重置（所有者级审计）。
export { computerSettingsViewOf } from "./domain/value-objects/computer/computerSettingsProtocol";
export type {
  ComputerResetClient,
  ComputerSettingsStatus,
  ComputerSettingsView,
} from "./domain/value-objects/computer/computerSettingsProtocol";
// 云电脑封禁（SIGLA-2207，ADR-0256 §7 / ADR-0258 §2 §4）：理由码封闭清单、方向、`BotComputer` 存储形状。
export {
  COMPUTER_BAN_DIRECTIONS,
  COMPUTER_BAN_REASONS,
  decodeComputerBanRecord,
} from "./domain/value-objects/computer/computerBan";
export type {
  ComputerBanDirection,
  ComputerBanReason,
  ComputerBanRecord,
} from "./domain/value-objects/computer/computerBan";
// 运营元数据字段白名单（SIGLA-2207，ADR-0258 §4 §6）：只记元数据，命令文本 / 输出不进日志。
export {
  computerCallOpsOf,
  computerEgressBytesOpsOf,
  computerEgressDeniedOpsOf,
  computerOpsMetadataOf,
  computerSettleOpsOf,
  COMPUTER_OPS_FIELDS,
} from "./domain/value-objects/computer/computerOpsMetadata";
export type {
  ComputerOpsField,
  ComputerOpsMetadata,
} from "./domain/value-objects/computer/computerOpsMetadata";
// 出网 Worker 判定与启动参数构建器（SIGLA-2198，ADR-0256 §1–§3、§6–§7）
export {
  computerEgressCostOf,
  computerEgressDenialMessage,
  computerEgressPolicyOf,
  decideComputerEgress,
  takeComputerEgressTokens,
} from "./domain/calculators/computer/computerEgress";
export type {
  ComputerEgressBucket,
  ComputerEgressBucketState,
  ComputerEgressDenyReason,
  ComputerEgressPolicy,
  ComputerEgressTake,
} from "./domain/calculators/computer/computerEgress";
export {
  buildComputerStartEnv,
  COMPUTER_START_ENV_KEYS,
} from "./domain/calculators/computer/computerStartEnv";
export type {
  ComputerAccountContext,
  ComputerStartEnv,
} from "./domain/calculators/computer/computerStartEnv";

// —— 委托授权、交易策略、写管线、HL 读写 tool 与执行网关（SIGLA-1827 / 1832 起）：SIG-87 起归 `@sigla/trade-execution/server`，
// 组合根（apps/bot）直接从那里装配；本门只给它们要的 bot 端口实现（`runWriteOriginClaims`）。——

// —— 桌面节点：接入、节点通道与撤销（SIGLA-2245，ADR-0262，规格 `docs/bot/desktop-node.md` §2 / §11）——
export { DesktopNodeService } from "./application/desktop/DesktopNodeService";
export {
  DESKTOP_NODE_SWEEP_INTERVAL_SEC,
  DESKTOP_NODE_TICKET_TTL_MS,
} from "./application/desktop/DesktopNodeService";
export type {
  DesktopNodeConnections,
  DesktopNodeRemovalReason,
  DispatchResult as DesktopNodeDispatchResult,
  EnrollResult as DesktopNodeEnrollResult,
  RenameDesktopNodeResult,
  RevokeTrustResult,
  TicketRequest as DesktopNodeTicketRequest,
  TicketResult as DesktopNodeTicketResult,
} from "./application/desktop/DesktopNodeService";
export {
  DESKTOP_NODE_ENROLLMENT_TTL_MS,
  DESKTOP_NODE_NAME_MAX,
  desktopNodeIsCandidate,
  uniqueDesktopNodeName,
} from "./domain/entities/desktopNode";
export type { DesktopNode, DesktopNodeStatus } from "./domain/entities/desktopNode";
export {
  appVersionAllowed,
  DEFAULT_DESKTOP_CONFIG,
  DESKTOP_CAPABILITIES,
  desktopConfigOf,
} from "./domain/value-objects/desktop/desktopConfig";
export type {
  DesktopCapability,
  DesktopConfig,
  MinAppVersion,
} from "./domain/value-objects/desktop/desktopConfig";
export {
  decodeDesktopNodeDownFrame,
  decodeDesktopNodeUpFrame,
  DESKTOP_COPY_CHUNK_BYTES,
  DESKTOP_COPY_CHUNK_MAX_CHARS,
  DESKTOP_NODE_CLOSE,
  DESKTOP_NODE_PING,
  DESKTOP_NODE_PONG,
  DESKTOP_NODE_TICKET_SKEW_MS,
  desktopNodeShouldReconnect,
  desktopNodeTicketMessage,
  encodeDesktopNodeFrame,
} from "./domain/value-objects/desktop/desktopNodeProtocol";
export {
  DESKTOP_USER_INTENT_MAX,
  desktopUserIntent,
} from "./domain/value-objects/desktop/desktopUserIntent";
export type {
  DesktopNodeDownFrame,
  DesktopNodeMirror,
  DesktopNodeUpFrame,
} from "./domain/value-objects/desktop/desktopNodeProtocol";
export type {
  DesktopNodesView,
  DesktopNodeView,
} from "./domain/value-objects/desktop/desktopNodeSettingsProtocol";
// —— 留痕、审计与安全信号（SIGLA-2260，规格 §9，ADR-0271 经 0274 §13 / 0277 §11 修订）——
export {
  DESKTOP_AUDIT_STAGES,
  DESKTOP_BLOCK_SIGNALS,
  DESKTOP_HEALTH_SIGNALS,
  DESKTOP_INCIDENT_SIGNALS,
  desktopActivityOf,
  desktopMirrorAuditEvents,
  desktopPendingIncidentAuditEvents,
  desktopTelemetryAuditEvents,
  desktopTelemetryMetricsOf,
  isDesktopIncidentSignal,
} from "./domain/value-objects/desktop/desktopAudit";
export type {
  DesktopAuditEvent,
  DesktopAuditStage,
  DesktopNodeActivityView,
  DesktopTelemetryMetricPoint,
  DesktopTrustOffSide,
} from "./domain/value-objects/desktop/desktopAudit";
export {
  deriveDesktopNodeKey,
  desktopNodeKeyFingerprint,
  openDesktopNodeToken,
  sealDesktopNodeToken,
} from "./infrastructure/crypto/desktopNodeSeal";

// —— 审批手机：扫码钉住、批准签名（SIGLA-2252，规格 §4.4，ADR-0274 §5）——
export {
  base64UrlToBytes,
  bytesToBase64Url,
  DESKTOP_APPROVAL_SKEW_MS,
  DESKTOP_APPROVER_PAIRING_TTL_MS,
  DESKTOP_APPROVERS_MAX,
  desktopApprovalMessage,
  desktopApproverName,
  desktopApproverPairingMessage,
  encodeDesktopApproverPairingCode,
} from "./domain/value-objects/desktop/desktopApproval";
export type {
  DesktopApprovalDecision,
  DesktopApproverPairingCode,
} from "./domain/value-objects/desktop/desktopApproval";
export {
  desktopApproverIdOf,
  desktopApproverPairingMac,
  isDesktopApproverPublicKey,
  newDesktopApproverPairingKey,
  verifyDesktopApprovalSignature,
  verifyDesktopApproverPairingMac,
} from "./infrastructure/crypto/desktopApprovalCrypto";
export {
  DESKTOP_APPROVER_PAIRING_OUTCOMES,
  type DesktopApproverPairingOutcome,
} from "./domain/value-objects/desktop/desktopNodeProtocol";
export type {
  PairApproverResult,
  RemoveApproverResult,
} from "./application/desktop/DesktopNodeService";
export type { DesktopApproverPairingStatus } from "./infrastructure/sqlite/repositories/desktop/DesktopApproverRepository";

// —— 桌面动作：`desktop__browser_read` 经 DO 下发（SIGLA-2246，ADR-0261 §5 §8 / ADR-0274 §2–§4）——
export { DesktopActionService } from "./application/desktop/DesktopActionService";
export type {
  DesktopActionRequest,
  DesktopActionServiceDeps,
  DesktopActionResult,
  DesktopDecidedBy,
  DesktopDispatchOutcome,
  SubmitApprovalResult as DesktopSubmitApprovalResult,
} from "./application/desktop/DesktopActionService";
// —— 手机批准（SIGLA-2253，规格 §4.2–§4.4）——
export {
  DESKTOP_CONFIRM_ESCALATE_MS,
  DESKTOP_CONFIRM_WAIT_MS,
  desktopConfirmationEvent,
  desktopConfirmationWakeAt,
  startDesktopConfirmation,
} from "./domain/calculators/desktop/desktopConfirmationRoute";
export type {
  DesktopConfirmationEffect,
  DesktopConfirmationRoute,
  DesktopConfirmationRouteEvent,
} from "./domain/calculators/desktop/desktopConfirmationRoute";
export type { DesktopApprovalContent } from "./domain/value-objects/desktop/desktopNodeProtocol";
export { DESKTOP_APPROVAL_DEEP_LINK_TARGET } from "./domain/value-objects/desktop/desktopApprovalRequest";
export type { DesktopApprovalRequestView } from "./domain/value-objects/desktop/desktopApprovalRequest";
export {
  DESKTOP_ACTION_STATES,
  DESKTOP_ACTION_TIMEOUT_MS,
} from "./domain/value-objects/desktop/desktopActionLedger";
export type { DesktopActionState } from "./domain/value-objects/desktop/desktopActionLedger";
export {
  DESKTOP_CONFIRMATION_FRAME,
  confirmationCardStateOf,
  decodeDesktopConfirmationFrame,
  desktopConfirmationFrameOf,
} from "./domain/value-objects/desktop/desktopConfirmationProtocol";
export type { DesktopConfirmationFrame } from "./domain/value-objects/desktop/desktopConfirmationProtocol";
export {
  DESKTOP_GATE,
  DESKTOP_TOOL_NAMES,
  DESKTOP_TOOL_PACK,
  DesktopToolOutputSchema,
} from "./domain/tools/desktop/desktopToolPack";
export type { DesktopToolName } from "./domain/tools/desktop/desktopToolPack";
export {
  DESKTOP_BROWSER_TABS_TOOL,
  DESKTOP_TABS_MAX,
  DESKTOP_TAB_TITLE_MAX_CHARS,
  DESKTOP_TAB_URL_MAX_CHARS,
  DesktopBrowserTabsInputSchema,
  decodeDesktopTabs,
  desktopBrowserTabsDescription,
  desktopBrowserTabsOutput,
} from "./domain/tools/desktop/desktopBrowserTabs";
export type {
  DesktopBrowserTab,
  DesktopBrowserTabsInput,
  DesktopBrowserTabsOutput,
} from "./domain/tools/desktop/desktopBrowserTabs";
export {
  DESKTOP_BROWSER_SCREENSHOT_TOOL,
  DESKTOP_SCREENSHOT_MAX_CHARS,
  DesktopBrowserScreenshotInputSchema,
  decodeDesktopScreenshot,
  desktopBrowserScreenshotDescription,
  desktopBrowserScreenshotOutput,
} from "./domain/tools/desktop/desktopBrowserScreenshot";
export type {
  DesktopBrowserScreenshotInput,
  DesktopBrowserScreenshotOutput,
  DesktopScreenshot,
} from "./domain/tools/desktop/desktopBrowserScreenshot";
export {
  DESKTOP_ACT_KEYS,
  DESKTOP_BROWSER_ACT_TOOL,
  DesktopBrowserActInputSchema,
  DesktopBrowserActionSchema,
  decodeDesktopActResult,
  desktopBrowserActDescription,
  desktopBrowserActOutput,
  desktopElementText,
  isDesktopActKey,
} from "./domain/tools/desktop/desktopBrowserAct";
export type {
  DesktopActKey,
  DesktopActResult,
  DesktopBrowserActInput,
  DesktopBrowserActOutput,
  DesktopBrowserAction,
} from "./domain/tools/desktop/desktopBrowserAct";
// —— 桌面文件三件与 H2 沙箱（SIGLA-2254，规格 §5.2 / §5.3）——
export {
  DESKTOP_COPY_MAX_BYTES,
  DESKTOP_COPY_TO_COMPUTER_TOOL,
  DESKTOP_LIST_FILES_TOOL,
  DESKTOP_LIST_MAX_ENTRIES,
  DESKTOP_LIST_MAX_DEPTH,
  DESKTOP_LIST_BUDGET_ENTRIES,
  DESKTOP_LIST_BUDGET_MS,
  DESKTOP_READ_FILE_TOOL,
  DESKTOP_READ_DEFAULT_LINES,
  DESKTOP_READ_MAX_BYTES,
  DESKTOP_READ_WIRE_MAX_CHARS,
  DESKTOP_WRITE_FILE_TOOL,
  DESKTOP_WRITE_MAX_BYTES,
  DESKTOP_WRITE_PREVIEW_CHARS,
  DesktopCopyToComputerInputSchema,
  DesktopListFilesInputSchema,
  DesktopReadFileInputSchema,
  DesktopWriteFileInputSchema,
  copyToComputerAction,
  decodeDesktopFileCopy,
  decodeDesktopFileCopyRead,
  decodeDesktopFileListing,
  decodeDesktopFileParams,
  decodeDesktopFileRead,
  decodeDesktopFileWrite,
  desktopCopyToComputerOutput,
  desktopListFilesOutput,
  desktopReadFileOutput,
  desktopWriteBytes,
  desktopWriteFileOutput,
  desktopWritePreview,
  listFilesAction,
  readFileAction,
  writeFileAction,
} from "./domain/tools/desktop/desktopFiles";
export type {
  DesktopFileCopy,
  DesktopFileCopyRead,
  DesktopFileEntry,
  DesktopFileListing,
  DesktopFileRead,
  DesktopFileWrite,
} from "./domain/tools/desktop/desktopFiles";
export {
  DESKTOP_COMMAND_CWD_MAX_CHARS,
  DESKTOP_COMMAND_DEFAULT_TIMEOUT_SEC,
  DESKTOP_COMMAND_MAX_CHARS,
  DESKTOP_COMMAND_MAX_TIMEOUT_SEC,
  DESKTOP_COMMAND_OUTPUT_HEAD_CHARS,
  DESKTOP_COMMAND_OUTPUT_MAX_BYTES,
  DESKTOP_COMMAND_OUTPUT_TAIL_CHARS,
  DESKTOP_RUN_TOOL,
  DesktopRunInputSchema,
  decodeDesktopCommandResult,
  decodeDesktopRunParams,
  desktopCommandCard,
  desktopCommandText,
  desktopRunDescription,
  desktopRunOutput,
  desktopRunStoppedOutput,
  desktopRunTimeoutOutput,
  runAction,
} from "./domain/tools/desktop/desktopCommands";
export type {
  DesktopCommandResult,
  DesktopCommandSide,
  DesktopCommandText,
  DesktopCommandTruncation,
  DesktopRunInput,
  DesktopRunOutput,
  DesktopRunStoppedOutput,
  DesktopRunTimeoutOutput,
} from "./domain/tools/desktop/desktopCommands";
// 后台命令（SIGLA-2256，ADR-0277）：`background` 启动、读输出 / 停止 / 列表三件、`desktop_command` 唤起的提示。
export {
  commandListAction,
  commandOutputAction,
  commandStopAction,
  decodeDesktopBackgroundList,
  decodeDesktopBackgroundOutput,
  decodeDesktopBackgroundParams,
  decodeDesktopBackgroundStarted,
  decodeDesktopBackgroundStop,
  DESKTOP_BACKGROUND_KILLED_REASONS,
  DESKTOP_BACKGROUND_LOG_MAX_BYTES,
  DESKTOP_BACKGROUND_MAX_DURATION_MS,
  DESKTOP_BACKGROUND_MAX_RUNNING,
  DESKTOP_BACKGROUND_OUTPUT_MAX_CHARS,
  DESKTOP_BACKGROUND_RETENTION_MS,
  DESKTOP_BACKGROUND_STATES,
  DESKTOP_BACKGROUND_SUMMARY_MAX_CHARS,
  DESKTOP_COMMAND_LIST_TOOL,
  DESKTOP_COMMAND_OUTPUT_TOOL,
  DESKTOP_COMMAND_STOP_TOOL,
  desktopBackgroundListOutput,
  desktopBackgroundOutputOutput,
  desktopBackgroundStartedOutput,
  desktopBackgroundStopOutput,
  desktopBackgroundSummary,
  desktopCommandFinishedPrompt,
} from "./domain/tools/desktop/desktopBackgroundCommands";
export type {
  DesktopBackgroundKilledReason,
  DesktopBackgroundListItem,
  DesktopBackgroundOutputChunk,
  DesktopBackgroundQuery,
  DesktopBackgroundStarted,
  DesktopBackgroundState,
  DesktopBackgroundStatus,
  DesktopBackgroundStopResult,
  DesktopBackgroundStoppedBy,
} from "./domain/tools/desktop/desktopBackgroundCommands";
export type { DesktopCommandRecord } from "./infrastructure/sqlite/repositories/desktop/DesktopCommandRepository";
export {
  desktopProtectedPathMatch,
  desktopSandboxProfile,
} from "./domain/value-objects/desktop/desktopSandboxProfile";
export type { DesktopSandboxProfileInput } from "./domain/value-objects/desktop/desktopSandboxProfile";
export {
  DESKTOP_BROWSER_INTERNAL_SCHEMES,
  DESKTOP_FINANCE_BASELINE,
  financeSiteMatch,
  financeSitesOf,
  isBrowserInternalUrl,
  normalizeSiteHost,
} from "./domain/tools/desktop/desktopFinanceSites";
export type {
  DesktopFinanceBlock,
  DesktopFinanceSite,
} from "./domain/tools/desktop/desktopFinanceSites";
export {
  DESKTOP_BROWSER_READ_TOOL,
  DESKTOP_EXECUTOR_GUIDE,
  DESKTOP_SNAPSHOT_MAX_CHARS,
  DesktopBrowserReadInputSchema,
  clipDesktopText,
  decodeDesktopSnapshot,
  desktopBrowserReadDescription,
  desktopBrowserReadOutput,
  desktopConfirmationCard,
  desktopConfirmationCardsOf,
  truncateDesktopSnapshot,
} from "./domain/tools/desktop/desktopBrowserRead";
export type {
  DesktopBrowserReadInput,
  DesktopBrowserReadOutput,
  DesktopSnapshot,
  DesktopSnapshotTruncation,
} from "./domain/tools/desktop/desktopBrowserRead";
export {
  DESKTOP_CONFIRMATION_STATES,
  DESKTOP_CONFIRMATION_SIDES,
  desktopExecutionTarget,
} from "./domain/tools/desktop/desktopCards";
export type {
  DesktopBackgroundCard,
  DesktopBrowserCard,
  DesktopCard,
  DesktopCommandCard,
  DesktopConfirmationCard,
  DesktopConfirmationSide,
  DesktopConfirmationState,
} from "./domain/tools/desktop/desktopCards";
export {
  DESKTOP_ACTION_TOOLS,
  browserActAction,
  browserActParams,
  browserReadAction,
  browserScreenshotAction,
  browserTabsAction,
  decodeBrowserActParams,
  desktopActionCanonical,
  desktopActionHash,
} from "./domain/tools/desktop/desktopActions";
export type { DesktopAction, DesktopActionCategory } from "./domain/tools/desktop/desktopActions";
export { desktopCardKey, desktopCardsOf } from "./domain/calculators/desktop/desktopView";
export type {
  DesktopConfirmationSignal,
  DesktopThreadCard,
} from "./domain/calculators/desktop/desktopView";
export {
  DESKTOP_CARD_ERROR_CODES,
  DESKTOP_CONFIRMATION_ERROR_CODES,
  DESKTOP_ERROR_CARD_ACTIONS,
  DESKTOP_ERROR_CODES,
  desktopErrorPresentation,
  desktopNodeErrorOf,
  desktopToolError,
} from "./domain/tools/desktop/desktopErrors";
export type {
  DesktopErrorCardAction,
  DesktopErrorCode,
  DesktopErrorPresentation,
  DesktopToolError,
} from "./domain/tools/desktop/desktopErrors";
export {
  desktopNodeCandidates,
  desktopPackVisible,
  selectDesktopNode,
} from "./domain/tools/desktop/desktopNodeSelection";
export type {
  DesktopNodeCandidate,
  DesktopNodeSelection,
} from "./domain/tools/desktop/desktopNodeSelection";

// —— 事实扩展与能力门（ADR-0327 §3）：组合根并进注册表 ——
export { COMPUTER_FACTS_EXTENSION, writesIntoComputer } from "./domain/tools/computerFacts";
export type { ComputerExt } from "./domain/tools/computerFacts";

// —— 自有表（`xt_` 前缀，ADR-0327 §4）：迁移集与 repository 装配 ——
export { EXECUTION_TARGET_MIGRATIONS } from "./infrastructure/sqlite/migrationSets";
export {
  createExecutionTargetRepositories,
  openExecutionTargetDatabase,
} from "./infrastructure/sqlite/executionTargetDatabase";
export type {
  ExecutionTargetDatabaseOptions,
  ExecutionTargetRepositories,
} from "./infrastructure/sqlite/executionTargetDatabase";
export { ComputerSettlementRepository } from "./infrastructure/sqlite/repositories/allowance/ComputerSettlementRepository";
export { ComputerArtifactRepository } from "./infrastructure/sqlite/repositories/ComputerArtifactRepository";
export { DesktopActionRepository } from "./infrastructure/sqlite/repositories/desktop/DesktopActionRepository";
export { DesktopApproverRepository } from "./infrastructure/sqlite/repositories/desktop/DesktopApproverRepository";
export { DesktopCommandRepository } from "./infrastructure/sqlite/repositories/desktop/DesktopCommandRepository";
export { DesktopNodeRepository } from "./infrastructure/sqlite/repositories/desktop/DesktopNodeRepository";
export { computerRunSecondsTotal } from "./domain/calculators/computer/computerMetering";
export { COMPUTER_CARD_KINDS } from "./domain/tools/computer/computerToolPack";
export { DESKTOP_CARD_KINDS } from "./domain/tools/desktop/desktopToolPack";
export { COMPUTER_THREAD_CARD_KINDS } from "./domain/cards/computerThreadCards";
