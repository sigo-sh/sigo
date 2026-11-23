// 云电脑产物卡（SIGLA-2203，ADR-0257 §8）：`computer.artifact` 的展示字段（字节从下载接口现取）。
export type { ComputerArtifactCard } from "./domain/tools/computer/computerArtifact";
export type { ExecutionTarget } from "./domain/tools/executionTarget";
export type {
  ComputerConnectorRead,
  ComputerExecTruncation,
  ComputerExecView,
  ComputerOutputLine,
} from "./domain/calculators/computer/computerExecView";
export type { ComputerRebuildReason } from "./domain/calculators/computer/computerStandby";
export type {
  ComputerFileDiffRow,
  ComputerFileView,
  ComputerThreadCard,
} from "./domain/calculators/computer/computerFileView";
export type {
  DesktopAuditAction,
  DesktopAuditDay,
  DesktopAuditEntryView,
  DesktopAuditOutcome,
  DesktopAuditRecord,
  DesktopAuditSide,
} from "./domain/calculators/desktop/desktopAuditView";
export type {
  DesktopConfirmationSignal,
  DesktopErrorCardView,
  DesktopThreadCard,
} from "./domain/calculators/desktop/desktopView";
export type {
  DesktopBackgroundCard,
  DesktopBrowserCard,
  DesktopCommandCard,
  DesktopConfirmationCard,
  DesktopConfirmationSide,
  DesktopConfirmationState,
  DesktopFileCard,
} from "./domain/tools/desktop/desktopCards";
export type {
  DesktopBackgroundDisplay,
  DesktopBackgroundPhase,
} from "./domain/calculators/desktop/desktopBackgroundView";
export type {
  DesktopBackgroundKilledReason,
  DesktopBackgroundState,
} from "./domain/value-objects/desktop/desktopBackgroundCommand";
export type {
  DesktopErrorCardAction,
  DesktopErrorCode,
  DesktopErrorPresentation,
} from "./domain/tools/desktop/desktopErrors";
export type { DesktopConfirmationFrame } from "./domain/value-objects/desktop/desktopConfirmationProtocol";
export type {
  ComputerMachineStatus,
  ComputerOutputChunk,
  ComputerOutputFrame,
  ComputerStatusFrame,
} from "./domain/value-objects/computer/computerOutputProtocol";
export type {
  ComputerResetClient,
  ComputerSettingsStatus,
  ComputerSettingsView,
} from "./domain/value-objects/computer/computerSettingsProtocol";
// 云电脑封禁（SIGLA-2207，ADR-0256 §7 / ADR-0258 §2 §4）：客户端只需要解码视图（`bannedAt`），理由码归运营 / 审计。
export type { ComputerBanReason } from "./domain/value-objects/computer/computerBan";
export { useUploadComputerFile } from "./headless/hooks/computer/useComputerUpload";
export { useBotComputer, useResetComputer } from "./headless/hooks/computer/useBotComputer";
// 桌面节点：Bot 设置「执行端」区（SIGLA-2245，规格 §10.1）——列表 + 远程只能收紧（关开关 / 关信任 / 移除）。
export {
  useBotDesktopNodes,
  useDisableDesktopNode,
  useEnrollDesktopNode,
  useRemoveDesktopNode,
  useRenameDesktopNode,
  useRevokeDesktopNodeTrust,
  useStopDesktopCommand,
  // 审批手机（SIGLA-2252，规格 §4.4）：手机扫码钉住 + 结果页轮询；三端删。
  useDesktopApproverPairing,
  usePairDesktopApprover,
  useRemoveDesktopNodeApprover,
  // 手机批准（SIGLA-2253，规格 §4.3 / §4.4）：批准卡拉取 + 提交签名。
  useDesktopApproval,
  useSubmitDesktopApproval,
} from "./headless/hooks/computer/useBotDesktopNodes";
export type {
  DesktopApprovalContentView,
  DesktopApprovalFieldKind,
  DesktopApprovalRequestView,
  DesktopApprovalStatus,
} from "./domain/value-objects/desktop/desktopApprovalRequest";
export type {
  DesktopApproverPairingState,
  DesktopApproverView,
  DesktopBackgroundCommandView,
  DesktopNodesView,
  DesktopNodeView,
} from "./domain/value-objects/desktop/desktopNodeSettingsProtocol";
/** 桌面节点最近活动的 stage（详情页「最近活动」，SIGLA-2260）。 */
export type {
  DesktopAuditStage,
  DesktopNodeActivityView,
} from "./domain/value-objects/desktop/desktopAudit";
export type {
  DesktopApprovalDecision,
  DesktopApproverPairingCode,
} from "./domain/value-objects/desktop/desktopApproval";
export type {
  BotDesktopNodesFailure,
  DesktopNodeEnrollment,
} from "./infrastructure/client/botDesktopNodesApi";
export type { ComputerAllowanceNoticeState } from "./domain/calculators/allowance/computerUsage";
// 云电脑产物（SIGLA-2203）：预览取 Blob 转 object URL，下载点一次取一次。
export {
  useBotArtifactBlob,
  useDownloadBotArtifact,
} from "./headless/hooks/computer/useBotArtifact";

// 壳注入所有者会话读取口（ADR-0323 §5 `*RuntimeSlot` 形态）：云电脑 / 桌面节点 hook 只认这份最小形状，壳用同一份会话实现。
export {
  executionTargetRuntimeSlot,
  useExecutionTargetRuntime,
} from "./headless/providers/executionTargetRuntimeSlot";
export type {
  ExecutionTargetRuntime,
  OwnerCredentialRead,
  OwnerSessionRef,
  RejectedSessionOutcome,
} from "./infrastructure/client/executionTargetRuntime";
export type {
  ComputerUploadFile,
  ComputerUploadReceipt,
} from "./infrastructure/client/botComputerFilesApi";

// 执行端在线程连接上的旁路帧与短期状态（SIG-234 从核心线程 store 迁来）
export {
  useExecutionTargetThreadState,
  type ExecutionTargetThreadState,
} from "./headless/thread/useExecutionTargetThreadState";
