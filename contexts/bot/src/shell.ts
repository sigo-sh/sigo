/**
 * bot context 的 `/shell` 门：壳（apps/web / apps/mobile）**非渲染代码**专用的 React-free 消费面（ADR-0341 §1）。
 * SIG-112 把包根收窄到 §5 形态时，壳在用的 domain 常量 / 错误类 / 纯函数 / 协议编解码迁到此处。
 */

export { botChatCardOf, botToolCallIdOf } from "./application/client/botChatCardParts";

export { threadEditErrorMessage, threadRemoveErrorMessage } from "./headless/thread/threadEditCopy";

export { planBotDeepLink } from "./application/client/botDeepLink";

export { resolveBotTabState } from "./application/client/botTabState";

export {
  profileMemoryLeadsText,
  profileMemoryNoteView,
  profileMemoryNotesOf,
  profileMemorySnapshotOf,
} from "./application/client/profileMemoryModel";

export {
  profileEntriesNewestFirst,
  profileEntrySourceMessage,
  profileIsFull,
  profileUsedPercent,
} from "./application/client/profileView";

export {
  profileProposalReasons,
  profileProposalsOf,
  profileReceiptCardsOf,
} from "./application/client/proposalModel";

export { strategyDeploymentApprovalsOf } from "./application/client/strategyDeploymentApprovalModel";

export { groupUsageByDay } from "./application/client/usageModel";

export { chatInputBlock } from "./domain/calculators/allowance/chatInputBlock";

export {
  hostedUsageCard,
  hostedUsageHistory,
} from "./domain/calculators/allowance/hostedUsageCard";

export { defaultComposerBot } from "./domain/calculators/defaultBot";

export {
  BOT_CHAT_UNREAD_RULE,
  botChatActionsOf,
  botChatMessageKindOf,
  botChatMessagesOf,
} from "./application/client/chatView";
export type {
  BotChatCard,
  BotChatMessageKind,
  BotChatViewContext,
} from "./application/client/chatView";
export {
  botReplyDraftFor,
  botReplyDraftOf,
  botThreadModelOf,
} from "./application/client/botThreadModel";
export type { BotChatViewBase } from "./application/client/botThreadModel";

export {
  CORE_CARDLESS_TOOLS,
  CORE_THREAD_CARD_KINDS,
  hasTelegramUntrusted,
  messageText,
  parseRunCost,
  routineInputText,
  runDiagnostics,
} from "./domain/calculators/threadModel";

export { botUnreadRule } from "./domain/calculators/threadView";

export {
  allowedLinksOf,
  linkSegments,
  runSourceDomains,
  webSourcesOf,
} from "./domain/calculators/webSourceModel";

export {
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  PROFILE_ENTRY_MAX_LENGTH,
  PROFILE_MAX_ENTRIES,
} from "./domain/entities/bot";

export { BOT_TEMPLATES } from "./domain/templates/botTemplates";

export {
  TEMPLATE_EXAMPLE_THREADS,
  templateExampleCards,
} from "./domain/templates/templateExamples";

export {
  BOT_AVATAR_COLORS,
  BOT_AVATAR_SHAPES,
  randomBotAvatar,
} from "./domain/value-objects/botAvatar";

export { MAX_CHAT_ATTACHMENTS, attachmentsOfMetadata } from "./domain/value-objects/chatAttachment";

export {
  BOT_QUICK_REACTIONS,
  REACTION_KIND_LIMIT,
  REACTION_MAX_LENGTH,
} from "./domain/value-objects/threadAnnotations";
export type { BotQuickReaction } from "./domain/value-objects/threadAnnotations";

export {
  SETTINGS_TARGETS,
  SHOW_SETTING_TOOL,
  isSettingsTarget,
} from "./domain/value-objects/settings/settingsTarget";

export { THREAD_SEARCH_TOOL } from "./domain/value-objects/threadSearchProtocol";

export { THREAD_PAGE_SIZE, messageCreatedAtOf } from "./domain/value-objects/threadSyncProtocol";

export { isOneOf } from "@sigla/shared-kernel";

export { requestMessageFocus, settleMessageFocus } from "./application/client/messageFocusStore";

export {
  clearPendingBotIntent,
  setGuestDraft,
  setPendingBotIntent,
  takePendingBotIntent,
} from "./headless/hooks/pendingBotIntent";

export { ownerKeyFailures, templatesUsable } from "./infrastructure/client/botAccessApi";

export { BotApiError } from "./infrastructure/client/botApi";

export { BotOwnerError } from "./infrastructure/client/botOwnerApi";

export { BotProfileError } from "./infrastructure/client/botProfileApi";

export { readOwnerAccessToken, withOwnerSession } from "./infrastructure/client/ownerSession";

export {
  desktopCommandInputOf,
  isDesktopCommandInput,
  messageEntryOf,
  messageInputOf,
  routineInputOf,
  runSummaryOf,
} from "./infrastructure/client/threadWire";
