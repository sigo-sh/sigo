// @sigla/bot — Sigla Bot context 的 `.` 门（两壳 headless）。Published Language 见 ../CONTEXT.md。
//
// 两壳共用面：类型 / 零依赖常量、客户端面（wire 解码 / HTTP 客户端 / 线程与 Routine 派生）与 headless hooks
// （React Query、`agents/react` 聊天），平台差异经 `botRuntimeSlot` 注入。运行时服务面（repository / 迁移 / zod /
// 模板 / provider）在 `/server` 门，`apps/bot` / `apps/server` 不得走本门（会拖进 React 图）。
export type { OwnerStatus, TemplateKey } from "./domain/value-objects/enums";

export type { BotAvatar, BotAvatarColor, BotAvatarShape } from "./domain/value-objects/botAvatar";
export type { SettingsCard, SettingsTarget } from "./domain/value-objects/settings/settingsTarget";
export type {
  BotView,
  ChatRejectReason,
  ModelAccessView,
  ModelUsageView,
  RunView,
} from "./domain/value-objects/chatProtocol";
export type { ChatAttachment } from "./domain/value-objects/chatAttachment";
export type { BotReplyDraft } from "./headless/thread/threadStore";
/** 模拟部署确认卡（SIGLA-1880）：四个部署管理 tool 共用一张 `strategy.deployment` 卡，状态取回执。 */
export type {
  StrategyDeploymentApprovalCard,
  StrategyDeploymentFailureCode,
  StrategyDeploymentOutcome,
  StrategyDeploymentScriptError,
  StrategyDeploymentStatus,
} from "./application/client/strategyDeploymentApprovalModel";
export type {
  ApprovalReceipt,
  ApprovalView,
  AwaitingApprovalOutput,
} from "./domain/value-objects/approvalProtocol";
export type { ApprovalStatus } from "@sigla/approval-protocol";
export type {
  ProfileAutoWriteOutput,
  ProfileEntryChange,
  ProfileEntryOrigin,
  ProfileEntryView,
  ProfileSnapshot,
  ProfileToolName,
  ProfileWriteError,
  ProfileWriteOutcome,
  ProfileWriteRejection,
} from "./domain/value-objects/proposalProtocol";
export type { BotTemplate, TemplateCostEstimate } from "./domain/templates/botTemplates";
export type {
  TemplateExampleMessage,
  TemplateExampleSender,
  TemplateExampleThread,
  TemplateExampleToolCall,
} from "./domain/templates/templateExamples";
export type { BotOwnerSummary, BotAccess } from "./infrastructure/client/botAccessApi";
export type { BotApiFailure, BotInput, BotPatch, BotApi } from "./infrastructure/client/botApi";
export type { BotOwnerFailure } from "./infrastructure/client/botOwnerApi";
export type { BotProfileFailure, BotProfileApi } from "./infrastructure/client/botProfileApi";
export type { QuotaUsage, BotQuota } from "./infrastructure/client/botQuotaApi";
export type {
  BotOwnerSession,
  OwnerCredentialRead,
  RejectedSessionOutcome,
  BotVisibility,
  BotRuntime,
  BotHomeSnapshotPort,
  ThreadReplicaPort,
} from "./infrastructure/client/botRuntime";
export type { UsageTotals, UsageBucket, BotUsage } from "./infrastructure/client/botUsageApi";
export type { ThreadFrame } from "./infrastructure/client/threadWire";
export type {
  DesktopCommandInputMetadata,
  LoadOlderError,
  LoadOlderResult,
  MessageEntry,
  MessageInput,
  RoutineInputMetadata,
  RunSummaryMetadata,
  UsedSkillMetadata,
  ThreadCursor,
  ThreadDeltaFrame,
  ThreadSyncFrame,
} from "./domain/value-objects/threadSyncProtocol";
export type {
  BotDeepLinkParams,
  BotDeepLinkContext,
  BotMessageFocus,
  BotDeepLinkPlan,
} from "./application/client/botDeepLink";
export type { BotTabState, BotTabInputs } from "./application/client/botTabState";
export type { ProfileProposalReasons } from "./application/client/proposalModel";
/** 记忆行（SIGLA-2022）：画像 tool 当场写完的 `Remembered` / `Updated` / `No longer remembered` / `Couldn't remember this`。 */
export type {
  ProfileMemoryNoteView,
  ProfileMemorySnapshot,
} from "./application/client/profileMemoryModel";
export type { ProfileMemoryNote } from "./application/client/profileMemoryModel";
export type {
  ProfileCard,
  ProfileProposalCard,
  ProfileReceiptCard,
  ProfileRetireProposalCard,
} from "./application/client/proposalModel";
/** 下单确认卡 + 回执卡（SIGLA-1832）：按 `hl__place_order` 的意图 + 报价快照渲染，状态取审批回执。 */
// webhook 审批卡头（ADR-0305 §6，SIGLA-2445）
/** 撤单确认卡 + 回执卡（SIGLA-1836）：按 `hl__cancel_orders` 的 oid / twapId 快照 + 预览行渲染，结论逐笔。 */
/** 改单 / 仓位止盈止损确认卡 + 回执卡（SIGLA-1837）：按意图快照 + 预览渲染，结论逐笔 / 逐腿。 */
/** TWAP / 逐仓保证金 / 杠杆确认卡 + 回执卡（SIGLA-1838）：三个单 action 写共用一张按 `kind` 判别的卡。 */
/** 批量下单表格确认卡 + 回执卡（SIGLA-2209，ADR-0260 §3）：逐笔 + 合计 notional，整批批准 / 拒绝，回执逐笔。 */
export type { UsageDay } from "./application/client/usageModel";
export type { BotCard, BotConnectionClose, CoreThreadCard } from "./domain/calculators/threadModel";
export type { WebSource, TextSegment } from "./domain/calculators/webSourceModel";
export { useMessageFocus } from "./headless/hooks/messageFocus";
export {
  useBotAccess,
  useBotAccessResult,
  useRetryBotAccess,
  type BotAccessResult,
} from "./headless/hooks/useBotAccess";
export { useConnectionGeneration, useBotChat } from "./headless/hooks/useBotChat";
export type { BotConnectionGeneration, BotChat } from "./headless/hooks/useBotChat";
export { useChatActionClock } from "./headless/hooks/useChatActionClock";
export type {
  BotChatCard,
  BotChatMessageKind,
  BotChatViewContext,
} from "./application/client/chatView";
export type { BotThreadConnector, BotThreadSocket } from "./headless/thread/BotThreadConnector";
export { useBotConversationSummaries } from "./headless/hooks/useBotConversationSummaries";
export { ThreadSyncProvider } from "./headless/thread/ThreadSync";
export type { ThreadSyncProps } from "./headless/thread/ThreadSync";
export {
  usePrefetchThread,
  usePreloadThreadReplicas,
  useThreadStoreLifecycle,
} from "./headless/thread/useThreadLifecycle";
export { useStopBotOwner, useResumeBotOwner, useDeleteBotData } from "./headless/hooks/useBotOwner";
export {
  useBotProfile,
  useAddProfileEntry,
  useUpdateProfileEntry,
  useDeleteProfileEntry,
  useUndoProfileEntry,
} from "./headless/hooks/useBotProfile";
export { useBotQuota } from "./headless/hooks/useBotQuota";
export type { ChatInputBlock } from "./domain/calculators/allowance/chatInputBlock";
export type {
  HostedUsageCard,
  HostedUsageDay,
  HostedUsageTone,
} from "./domain/calculators/allowance/hostedUsageCard";
export { useBotUsage } from "./headless/hooks/useBotUsage";
export {
  useBots,
  useCreateBot,
  useUpdateBot,
  useSetBotMuted,
  useDeleteBot,
  useBotRuns,
  useBotRun,
  useAnswerApproval,
} from "./headless/hooks/useBots";
// 懒登录（ADR-0239 §9，SIGLA-1952 / SIGLA-1953）：登录门拦下的意图 + 访客草稿；线程连上后补发草稿
export { useGuestDraft, usePendingBotIntent } from "./headless/hooks/pendingBotIntent";
export type { PendingBotIntent, PendingBotIntentKind } from "./headless/hooks/pendingBotIntent";
// 登录后补执行（SIG-22 从两壳下沉）：入口声明能处理什么，不能处理的意图不取；模板一键实例化两壳同一份
export { useResumePendingBotIntent } from "./headless/hooks/useResumePendingBotIntent";
export type { ResumeDraft } from "./headless/hooks/useResumePendingBotIntent";
export { useStartTemplate } from "./headless/hooks/useStartTemplate";
export type { TemplateCopyResolver } from "./headless/hooks/useStartTemplate";
export type {
  FromTemplateInput,
  TemplateInstantiationClient,
} from "./headless/hooks/useInstantiateTemplate";
export { useAutoSendDraft } from "./headless/hooks/useAutoSendDraft";
export { BotRuntimeProvider } from "./headless/providers/BotRuntimeProvider";
export { botRuntimeSlot, useBotRuntime } from "./headless/providers/botRuntimeSlot";
// 导入 / 信任 / 扫描（SIGLA-2486，ADR-0307 §2 / §5）：两壳即时预览与 DO 落库前复验同一份纯函数。
// 上传 / 导出（SIGLA-2487，ADR-0307 §2）：压缩包安全读取与上传解析两壳预览与 DO 复验同一份。
export type { BotModelAccessFailure } from "./infrastructure/client/botModelAccessApi";
export { useBotModelAccess, useSetBotModelAccess } from "./headless/hooks/useBotModelAccess";
