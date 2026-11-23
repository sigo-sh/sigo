// `@sigla/chat-kernel` 的门（ADR-0365）：三种会话（Bot 线程 / 私信 / 群频道）共用的统一消息视图。
// React-free、无领域不变量：只有形状与纯函数。各 context 把自己的 wire 消息投影成 `ChatMessageView`，两壳的统一界面只认本包。

export {
  clampComposerCaret,
  composerApplyText,
  composerDiff,
  composerEntitiesOf,
  composerInsertEntity,
  composerSegments,
  composerTriggerAt,
  EMPTY_COMPOSER_DOC,
  trimComposerDoc,
} from "./composer";
export type {
  ComposerChange,
  ComposerDoc,
  ComposerEntityCandidate,
  ComposerSegment,
  ComposerSelection,
  ComposerTextEdit,
  ComposerTrigger,
  ComposerTriggerChar,
} from "./composer";
export { isSafeHref, validEntitiesOf } from "./entity";
export type { Entity, EntityKind, MentionTarget } from "./entity";
export { plainTextOf, richTextEntitiesOf, richTextFromPlain } from "./richText";
export { completeStreamingMarkdown, parseChatMarkdown } from "./markdown";
export type { RichBlock, RichInline, RichListItem, RichTableAlign, RichText } from "./richText";
export { chatTextOf } from "./message";
export type {
  ChatAttachment,
  ChatAuthor,
  ChatAuthorKind,
  ChatContent,
  ChatMessageStatus,
  ChatMessageView,
  ChatReaction,
  ChatReplyRef,
} from "./message";
export { CHAT_ACTIONS, CHAT_MENU_ACTIONS, chatSeqUnreadRuleFor, hasMenuActions } from "./thread";
export type {
  ChatAction,
  ChatDraft,
  ChatOpResult,
  ChatSyncState,
  ChatThreadModel,
  ChatUnreadRule,
} from "./thread";
export { AUTHOR_RUN_GAP_MS, chatAuthorRunsOf, chatTimeMarksOf, sameLocalDay } from "./grouping";
export type { ChatRunPosition, ChatTimeMark } from "./grouping";
export { chatTimeMarkLabel } from "./timeLabel";
