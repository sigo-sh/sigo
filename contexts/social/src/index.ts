// `@sigla/social` 的 `.` 门（两壳消费，平台中立 headless）。domain 类型与常量 + 频道同步协议 + 会话连接器 / 摘要 hook
// （SIGLA-1929，ADR-0237）。服务端 schema、迁移与同步用例在 `@sigla/social/server`；内存假 DO 在 `@sigla/social/testing`。

export type {
  AttachmentKind,
  Badge,
  CardKind,
  ChannelAccess,
  ChannelAudience,
  ChannelHead,
  ChannelId,
  ChannelKind,
  ChannelNotifyLevel,
  ChannelPostPolicy,
  GroupAuditAction,
  GroupId,
  GroupJoinPolicy,
  GroupNotifyLevel,
  GroupOrigin,
  GroupRole,
  GroupVisibility,
  IconKind,
  JoinRequestStatus,
  MessageKind,
  ReportPriorityReason,
  ReportReason,
  ReportStatus,
  ReportTargetKind,
  SocialNotificationKind,
  UserId,
} from "./domain/social.types";

export type {
  DmPolicy,
  GroupInvitePolicy,
  SocialSettings,
  SocialSettingsView,
} from "./domain/socialSettings";
export type { DmEntryMode } from "./domain/dm/dmEligibility";
export type { DmModerationDisplay } from "./domain/dm/dmModerationView";

export type { DmSecretFinding, DmSecretKind, DmSecretSeverity } from "./domain/dm/dmSecretScan";
export type { DmQuickReaction } from "./domain/dm/messageActions";
export type { DmRequestSpamSignal } from "./domain/dm/requestPolicy";
export { type DmImageMime, type DmImageType } from "./domain/dm/dmMedia";
export type {
  DmCard,
  DmCardBotRunPayload,
  DmCardError,
  DmCardInput,
  DmCardMarketPayload,
  DmCardOrderPayload,
  DmCardParseResult,
  DmCardPayload,
  DmCardPositionPayload,
  DmCardStrategyPayload,
  DmCardTarget,
} from "./domain/dm/dmCard";
export type { DmCardDerived } from "./domain/calculators/dmCardView";
export type { AccountValueTier } from "./domain/dm/requestReputation";
export type {
  ConversationInboxUpdate,
  DmAvailabilityResponse,
  DmEditParams,
  DmEphemeralFrame,
  DmMemberStatus,
  DmMembersFrame,
  DmMuteDuration,
  DmOpenDeniedCode,
  DmOpenResponse,
  DmReactParams,
  DmReadFrame,
  DmRpcError,
  DmRpcMethod,
  DmRpcRequest,
  DmRpcResult,
  DmSendAttachment,
  DmSendMode,
  DmSendParams,
  DmTypingFrame,
  DmUnsendParams,
  InboxClearParams,
  InboxDeltaFrame,
  InboxEntryView,
  InboxMuteParams,
  InboxPinParams,
  InboxRpcError,
  InboxRpcMethod,
  InboxRpcRequest,
  InboxRpcResult,
  InboxSyncFrame,
  InboxWireFrame,
} from "./domain/value-objects/dmProtocol";
export type {
  ChannelAttachmentView,
  ChannelCursor,
  ChannelDeltaFrame,
  ChannelLoadOlderResult,
  ChannelMessageView,
  ChannelReactionView,
  ChannelSyncFrame,
  ChannelWireFrame,
} from "./domain/value-objects/channelSyncProtocol";
export type {
  ChannelSyncSink,
  ChannelSyncTransport,
} from "./application/ports/channelSyncTransport";
export type { DirectConversationConnector } from "./headless/dm/DirectConversationConnector";
export { createSocialRuntime, socialRuntimeSlot, useSocialRuntime } from "./headless/socialRuntime";
export type { SocialRuntime, SocialRuntimeDeps } from "./headless/socialRuntime";
export { useSocialConversationSummaries } from "./headless/inbox/useSocialConversationSummaries";
export type { GroupChannelUnread } from "./domain/calculators/groupInboxView";
export {
  type GroupAvatarLogo,
  type GroupListAvatar,
  type GroupListAvatarView,
} from "./domain/calculators/groupListAvatar";
export { type GroupListRowState } from "./domain/calculators/groupListRow";
export { type MarketGroupMembership } from "./domain/calculators/marketGroupPreview";
export {
  type GroupDirectoryView,
  type GroupDiscoveryActivity,
  type MarketGroupPreviewRow,
} from "./domain/calculators/groupDiscoveryView";
export { useDmPeerProfiles } from "./headless/dm/useDmPeerProfiles";
export type { DmPeerProfileEntry } from "./headless/dm/useDmPeerProfiles";
export { useGroupMentionJump } from "./headless/group/useGroupMentions";
export type { GroupMentionJump } from "./headless/group/useGroupMentions";
export { useInboxEntryMuted, useInboxMuteClock } from "./headless/inbox/useInboxMuteClock";
export type { DmTermsState } from "./application/ports/dmTransport";
export type { DmContentReport, DmMessageEvidence } from "./domain/dm/dmReports";
export type {
  ContentReport,
  ReportEvidenceAttachment,
  ReportMessageEvidence,
} from "./domain/reports/contentReports";
export type {
  DmConversationTransport,
  DmHttpPort,
  DmImageUploadInput,
  DmRequestAction,
  InboxConnection,
  InboxSyncSink,
  InboxTransport,
  SocialDmClient,
} from "./application/ports/dmTransport";
export type { SocialClientOptions, SocialWebSocket } from "./infrastructure/client/socialClient";
export type { SocialInboxConnector } from "./headless/inbox/SocialInboxConnector";
export type { InboxState } from "./application/inbox/inboxState";
export type { DmRequestState } from "./application/dm/dmRequestState";
export { useDmInbox } from "./headless/dm/useDmInbox";
export type { DmInbox } from "./headless/dm/useDmInbox";
export { useDmEntry } from "./headless/dm/useDmEntry";
export type { DmEntry } from "./headless/dm/useDmEntry";
export { useDirectConversation } from "./headless/dm/useDirectConversation";
export type { DirectConversation } from "./headless/dm/useDirectConversation";
export {
  useDmCardShareState,
  usePendingDmCardForGroup,
  usePendingDmCardForPeer,
} from "./headless/dm/dmCardShare";
export type { DmCardShareState } from "./headless/dm/dmCardShare";
export { useDmMediaSource } from "./headless/media/useDmMediaSource";
export type { DmMediaStatus, DmMediaView } from "./headless/media/useDmMediaSource";
export { useSocialSettings } from "./headless/useSocialSettings";
export type { SocialSettingsState } from "./headless/useSocialSettings";
export type { SocialSettingsUpdate } from "./application/settings/socialSettings";
export type { DmOutgoingAttachment } from "./application/dm/dmOutgoing";
export type { DmAttachmentItem } from "./application/dm/directChatView";
export type { ThreadSendRejection } from "./application/group/send/groupOutgoing";
export type { ThreadLinkRange, ThreadMentionRange } from "./application/group/chatRanges";
// 群聊（ADR-0278 / ADR-0279，SIGLA-2289 曳光弹）：协议、客户端、连接器与群页 hook。
export type {
  GroupAppealDecisionRequest,
  GroupAppealDecisionResponse,
  GroupAppealListResponse,
  GroupAppealReviewListResponse,
  GroupAppealReviewView,
  GroupAppealSubmitRequest,
  GroupAttachmentView,
  GroupBanListResponse,
  GroupBanView,
  GroupBatchFrame,
  GroupCashtagEntity,
  GroupChannelCreateRequest,
  GroupChannelHead,
  GroupChannelUpdateRequest,
  GroupChannelView,
  GroupConnectMode,
  GroupConnectResponse,
  GroupCreateInput,
  GroupCreateResponse,
  GroupDirectoryResponse,
  GroupDiscoveryEntry,
  GroupEditParams,
  GroupHelloFrame,
  GroupHttpError,
  GroupInvitationPrecheck,
  GroupInvitationPrecheckReason,
  GroupInvitationView,
  GroupInviteJoinResponse,
  GroupInviteLinkCreateInput,
  GroupInviteLinkView,
  GroupInvitePreview,
  GroupJoinRateSnapshot,
  GroupJoinRequestView,
  GroupJoinResponse,
  GroupLeaveResponse,
  GroupLinkEntity,
  GroupMediaUploadResponse,
  GroupMemberPage,
  GroupMemberRoleRequest,
  GroupMemberView,
  GroupMembersResponse,
  GroupMentionEntity,
  GroupMessageChangeFrame,
  GroupMessagePage,
  GroupMessageView,
  GroupModerationMemberRequest,
  GroupModerationMemberResponse,
  GroupModerationMessageRequest,
  GroupModerationMessageResponse,
  GroupModerationSettingsView,
  GroupModerationSlowModeRequest,
  GroupModerationSlowModeResponse,
  GroupNoticeFrame,
  GroupNoticeView,
  GroupOnlineFrame,
  GroupPersonCard,
  GroupPinListResponse,
  GroupPinMessageParams,
  GroupPinView,
  GroupPinsFrame,
  GroupProfileFrame,
  GroupRaidView,
  GroupReactParams,
  GroupReactionView,
  GroupReplyRef,
  GroupReportHandledView,
  GroupReportListResponse,
  GroupReportRequest,
  GroupReportResolveResponse,
  GroupReportResponse,
  GroupReportView,
  GroupRevokedFrame,
  GroupRpcError,
  GroupRpcMethod,
  GroupRpcRequest,
  GroupRpcResult,
  GroupSearchResponse,
  GroupSendParams,
  GroupServerFrame,
  GroupSpeakerResponse,
  GroupSpeakerView,
  GroupSystemMessageKind,
  GroupUnsendParams,
  GroupView,
  GroupWatchParams,
  MarketGroupJoinResponse,
  MarketGroupPreviewMessage,
  MarketGroupResponse,
  MarketGroupState,
  MarketGroupSummary,
  MarketGroupsResponse,
  SocialSystemNotificationPage,
  SocialSystemNotificationView,
} from "./domain/value-objects/groupProtocol";
export type { GroupMarketRef } from "./domain/group/groupMarketBinding";
export type {
  GroupChannelHeadView,
  GroupChannelReadView,
  GroupDigestDelivery,
  GroupHeadView,
  GroupHeadsResponse,
  GroupInboxEntryFrame,
  GroupInboxEntryView,
  GroupInboxInvitation,
  GroupInboxMembershipUpdate,
  GroupInboxMentionView,
  GroupLatestMessageView,
  GroupMarkReadParams,
  GroupMentionDelivery,
  GroupMentionKind,
  GroupMuteDuration,
  GroupMuteParams,
  GroupNotifyParams,
  GroupPinParams,
} from "./domain/value-objects/groupInboxProtocol";
export { useGroupReports } from "./headless/group/useGroupReports";
export type { GroupReportsState } from "./headless/group/useGroupReports";
export { useGroupAppeals } from "./headless/group/useGroupAppeals";
export type { GroupAppealsState } from "./headless/group/useGroupAppeals";
export { useGroupAppealReview } from "./headless/group/useGroupAppeals";
export type { GroupAppealReviewState } from "./headless/group/useGroupAppeals";
export { useMyBlockedIds } from "./headless/blocks/useMyBlockedIds";
export type {
  GroupHttpPort,
  GroupProfilePatch,
  GroupSocket,
  GroupSocketHandlers,
  GroupSocketPort,
  SocialGroupClient,
} from "./application/ports/groupTransport";
export type {
  GroupChannelConnector,
  GroupConnectorState,
  GroupConversationConnector,
  GroupLiveStatus,
  GroupMessageActionError,
} from "./headless/group/GroupChannelConnector";
export type { GroupConversationTransport } from "./headless/group/groupConversationSync";
export type {
  GroupSendFailure,
  GroupSendInput,
  GroupStore,
} from "./application/group/send/groupOutgoing";
export type {
  GroupChatActionContext,
  GroupChatContext,
  GroupChatMessageView,
  GroupChatThreadModel,
} from "./application/group/chat/groupChatView";
export { useGroupHeads } from "./headless/group/useGroupHeads";
export type { GroupHeads } from "./headless/group/useGroupHeads";
export { useCreateGroup, useGroupConversation } from "./headless/group/useGroupConversation";
export type {
  GroupActionError,
  GroupConversation,
  GroupImageUploadRejected,
} from "./headless/group/useGroupConversation";
export { useGroupSendRejection } from "./headless/group/useGroupSendRejection";
export type {
  GroupSendRejectionCode,
  GroupSendRejectionPlan,
} from "./domain/calculators/groupSendRejection";
export type {
  GroupAppealDecision,
  GroupAppealSummary,
  GroupFlag,
  GroupPageGate,
  GroupSystemBanner,
} from "./domain/calculators/groupPageGate";
export type {
  GroupBlockedTermDraftIssue,
  GroupInviteLinkStatus,
  GroupLinkHostDraftIssue,
  GroupMemberActions,
  GroupMemberModerationAction,
  GroupMemberRoleAction,
  GroupReportCard,
  GroupSettingsAbilities,
  GroupSettingsNavGroup,
  GroupSettingsSection,
  GroupSettingsSectionKey,
} from "./domain/calculators/groupSettingsPanel";
export { useGroupThreadStatus } from "./headless/group/useGroupThreadStatus";
export type {
  GroupComposerLock,
  GroupLocalAppealStatus,
  GroupNoticeBanner,
  GroupRaidBanner,
  GroupThreadStatus,
} from "./domain/calculators/groupThreadStatus";
export type {
  GroupMessageTombstone,
  GroupPinPreview,
} from "./domain/calculators/groupMessageDisplay";
export { useGroupAdmin, useGroupBans } from "./headless/group/useGroupAdmin";
export type { GroupAdmin } from "./headless/group/useGroupAdmin";
export { useGroupMemberList } from "./headless/group/useGroupMemberList";
export { useGroupView } from "./headless/group/useGroupView";
export { useDebounced } from "./headless/useDebounced";
export type { GroupViewState } from "./headless/group/useGroupView";
export type { GroupNoticeAppealStatus } from "./domain/reports/dispositions";
export { useGroupChannelBar, useGroupChannelList } from "./headless/group/useGroupChannelList";
export type { GroupChannelGlyph, GroupChannelTab } from "./domain/calculators/groupChannelBar";
export { useSystemNotifications } from "./headless/notifications/useSystemNotifications";
export type { SystemNotifications } from "./headless/notifications/useSystemNotifications";
export type { GroupChannelListItem } from "./headless/group/useGroupChannelList";

export type { GroupMemberList } from "./headless/group/useGroupMemberList";
export type { GroupInviteTtl, GroupInviteUseLimit } from "./domain/group/groupInvites";
export {
  useGroupInviteAdmin,
  useGroupInviteLink,
  useRespondGroupInvitation,
} from "./headless/group/useGroupInvites";
// 市场的自动群（SIGLA-2298）：按市场找群 + 首次加入即落地；`/groups/market/<market>` 两壳路由用。
export { useKnownMarketGroupState, useMarketGroup } from "./headless/group/useMarketGroup";
export type { MarketGroupEntry } from "./headless/group/useMarketGroup";
export {
  useGroupDirectory,
  useGroupSearch,
  useMarketGroups,
} from "./headless/group/useGroupDiscovery";
export type {
  GroupDirectoryResult,
  GroupSearchResult,
  MarketGroupsResult,
} from "./headless/group/useGroupDiscovery";
// 持仓徽章（ADR-0278 §12，SIGLA-2295）：domain 推导 + HL 读器（每地址 60 秒缓存、并发上限）。
export {
  type GroupPositionBadge,
  type GroupPositionBadgeInput,
  type GroupSpeakerPosition,
} from "./domain/calculators/groupPositionBadge";
export {
  type GroupSpeakerInfoPort,
  type GroupSpeakerPositionReader,
} from "./infrastructure/hl/groupSpeakerPositions";
export { useGroupSpeakerBadges } from "./headless/group/useGroupSpeakerBadges";
export type { GroupSpeakerBadges } from "./headless/group/useGroupSpeakerBadges";

// 群处置通知 / 群设置的本地化文案 hook（两壳合一，SIG-159）。
export { useNoticeReason, useNoticeReasonTitle } from "./headless/group/groupNoticeFormat";
export {
  useAgoLabel,
  useDurationLabel,
  useReasonLabel,
  useRoleLabel,
} from "./headless/group/groupSettingsLabels";

// 私信入口 hook（SIG-159 两壳合一）：登录用户 / 对方展示资料。
export { useDmSession } from "./headless/dm/useDmSession";
export { useDmPeerProfile } from "./headless/dm/useDmPeerProfile";
