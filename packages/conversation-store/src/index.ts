// `@sigla/conversation-store` 的门：壳无关、React-free 的会话 store（ADR-0237；待发送队列与分区字段见 ADR-0252 第 17 条）。
// Bot 线程与社交频道各自注入连接器与副本端口，两壳各自渲染；本包只定协议、状态机、注册表、待发送队列与 `ConversationSummary` 投影契约。

export { formatConversationKey } from "./protocol/conversationKey";
export type { ConversationKey, ConversationSource } from "./protocol/conversationKey";
export { CONVERSATION_PAGE_SIZE, ConversationCursorLostError } from "./protocol/syncProtocol";
export type {
  ConversationConnector,
  ConversationCursor,
  ConversationDeltaFrame,
  ConversationFrame,
  ConversationFrameSink,
  ConversationSyncFrame,
  LoadOlderResult,
} from "./protocol/syncProtocol";
export {
  conversationCursorOf,
  initialConversationState,
  mergeConversationMessages,
  reduceConversation,
  replicaOf,
} from "./state/conversationState";
export type {
  ConversationEvent,
  ConversationReplica,
  ConversationState,
  ConversationSyncState,
  ReadingAnchor,
} from "./state/conversationState";
export {
  attemptOutgoingEntry,
  confirmOutgoingEntry,
  dropOutgoingEntry,
  enqueueOutgoingEntry,
  failOutgoingEntry,
  isOutgoingQueued,
  pruneOutgoingEntries,
  rejectOutgoingEntry,
  restoreOutgoingEntries,
  retryOutgoingEntry,
} from "./state/outgoing";
export type { OutgoingEntry, OutgoingEntryInput, OutgoingStatus } from "./state/outgoing";
export {
  isEmptyConversation,
  landingOf,
  unreadAboveCount,
  unreadDividerOf,
} from "./state/conversationView";
export type { ConversationLanding, ConversationUnreadRule } from "./state/conversationView";
export type { ConversationReplicaPort } from "./store/replicaPort";
export {
  applyConversationFrame,
  attachConnector,
  bindConversationReplica,
  conversationHydrated,
  conversationStoreFor,
  dropOutgoing,
  dropRejectedOutgoing,
  enqueueOutgoing,
  findConversationStore,
  flushNextOutgoing,
  flushOutgoing,
  forgetAllConversations,
  forgetConversation,
  loadOlderConversation,
  markConversationRead,
  markOutgoingAttempted,
  markOutgoingConfirmed,
  markOutgoingFailed,
  markOutgoingRejected,
  observeConversationOwner,
  outgoingOf,
  publishConnected,
  resetConversationStoresForTest,
  resyncConversation,
  retryFailedOutgoing,
  retryOutgoing,
  saveReadingAnchor,
  startConversationSync,
  subscribeConversationRegistry,
} from "./store/conversationStore";
export type {
  ConversationStore,
  ConversationStoreState,
  OutgoingFlushOutcome,
} from "./store/conversationStore";
export {
  conversationBadgeCount,
  conversationUnreadHint,
  conversationUnreadLabel,
  mergeConversationSources,
  UNREAD_BADGE_MAX,
  sortConversationSummaries,
} from "./summary/conversationSummary";
export type {
  ConversationAvatar,
  ConversationEntryState,
  ConversationFolder,
  ConversationList,
  ConversationNotify,
  ConversationSummarySource,
  ConversationSummary,
  ConversationUnreadHint,
} from "./summary/conversationSummary";
