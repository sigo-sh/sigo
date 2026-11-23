// `@sigla/social/server`：apps/server 消费的门（SocialDirectConversation DO 的 schema、迁移与同步用例）。
// 无 React / 无 zustand——不再整体转发 `.` 门：它自 SIGLA-1929 起带 headless（React / react-query），不能进 Worker bundle。
// 公开用户资料只经 `@sigla/users/server` 取。

export * from "./domain/social.types";
export * from "./domain/socialRules";
export * from "./domain/socialSettings";
export {
  CHANNEL_LOAD_OLDER_METHOD,
  CHANNEL_PAGE_SIZE,
  channelUnreadCountOf,
} from "./domain/value-objects/channelSyncProtocol";
export type {
  ChannelAttachmentView,
  ChannelCursor,
  ChannelDeltaFrame,
  ChannelLoadOlderResult,
  ChannelMessageView,
  ChannelReactionView,
  ChannelSyncFrame,
  ChannelWireFrame,
  DmMessageModeration,
} from "./domain/value-objects/channelSyncProtocol";
export { foldDmMessageForViewer, foldDmMessagesForViewer } from "./domain/dm/dmModerationView";
export { blockState, isBlockedEitherWay, SocialBlockError } from "./application/blocks/userBlocks";
export type { BlockDependencies, BlockRepository } from "./application/blocks/userBlocks";
export {
  createD1BlockRepository,
  type SocialD1Session,
  type SocialD1Statement,
} from "./infrastructure/d1/d1BlockRepository";
export { followState, listFollowPage, SocialFollowError } from "./application/follows/userFollows";
export type {
  FollowCounts,
  FollowDependencies,
  FollowDirection,
  FollowEdge,
  FollowListPage,
  FollowRepository,
} from "./application/follows/userFollows";
export { createD1FollowRepository, readFollowCounts } from "./infrastructure/d1/d1FollowRepository";
export {
  createD1ReportSignalRepository,
  type ReportSignalRepository,
} from "./infrastructure/d1/d1ReportSignals";
export {
  createD1ContentReportRepository,
  insertContentReportRow,
} from "./infrastructure/d1/d1ContentReports";
export { createD1ReportResultNotifier } from "./infrastructure/d1/d1ReportResultNotifier";
export { createD1ModerationAppealRepository } from "./infrastructure/d1/d1ModerationAppeals";
export type {
  AppealWithDisposition,
  ModerationAppealRepository,
} from "./infrastructure/d1/d1ModerationAppeals";
export { groupReportViewOf, groupReportViewsOf } from "./domain/calculators/groupReportView";
export {
  reportGroup,
  reportUser,
  resolveContentReport,
} from "./application/moderation/contentReports";
export { claimReport, resolveAppeal, submitAppeal } from "./application/moderation/appeals";
export type {
  ClaimReportError,
  ResolveAppealError,
  SubmitAppealError,
  SubmitAppealInput,
} from "./application/moderation/appeals";
export type {
  ContentReportQueueEntry,
  ContentReportRepository,
  ContentReportTargetStats,
  ReportGroupInput,
  ReportResultNotifier,
  ReportUserInput,
  ReportWriteResult,
} from "./application/moderation/contentReports";
export {
  REPORT_CONTEXT_RADIUS,
  REPORT_SLA_MS,
  isReportPriority,
  parseReportEvidence,
} from "./domain/reports/contentReports";
export {
  APPEAL_WINDOW_MS,
  DISPOSITION_KINDS,
  OPS_APPEAL_SLA_MS,
  appealDeadlineAt,
  appealReviewerAllowed,
  groupAppealReviewAccess,
  appealWindowOpen,
  dispositionFromNotice,
  dispositionKindOfNotice,
  groupNoticeAppealOf,
} from "./domain/reports/dispositions";
export type {
  AppealReviewScope,
  AppealStatus,
  ContentAppeal,
  ContentDisposition,
  DispositionKind,
  DispositionSource,
  GroupAppealReviewAccess,
  GroupNoticeAppealStatus,
} from "./domain/reports/dispositions";
export type {
  ContentReport,
  ReportEvidenceAttachment,
  ReportMessageEvidence,
} from "./domain/reports/contentReports";
export { DM_REPORT_REASONS, isDmReportReason } from "./domain/dm/dmReports";
export type {
  DmContentReport,
  DmMessageEvidence,
  DmReportEvidenceAttachment,
} from "./domain/dm/dmReports";
export { reverseGroupDisposition } from "./application/group/moderation/groupDispositionReverse";
export {
  commitGroupMessageReport,
  groupEvidenceKeyOf,
  groupReportAttachmentsOf,
  planGroupMessageReport,
} from "./application/group/moderation/groupReports";
export type {
  GroupReportError,
  GroupReportPlan,
} from "./application/group/moderation/groupReports";
export {
  DmModerationError,
  readDmReportForOps,
  reportDmAccount,
  reportDmMessage,
  reportDmUser,
  resolveDmReport,
  setDmSuspension,
} from "./application/moderation/dmModeration";
export type {
  DmContentReportRepository,
  DmEvidenceStore,
  DmMessageSnapshot,
  DmModerationHost,
  DmReportNotifier,
} from "./application/moderation/dmModeration";
export { createD1SocialSettingsRepository } from "./infrastructure/d1/d1SocialSettingsRepository";
export {
  acceptCommunityTerms,
  readSocialSettings,
  SocialSettingsError,
  updateSocialSettings,
  writeSocialSuspension,
} from "./application/settings/socialSettings";
export type {
  SocialSettingsStore,
  SocialSettingsUpdate,
} from "./application/settings/socialSettings";
export {
  DIRECT_CONVERSATION_ID_PATTERN,
  directConversationIdOf,
  directPairOf,
  directPeerOf,
  isDirectConversationId,
  type DirectPair,
} from "./domain/dm/directConversation";
export { decideDmEntry, DM_ENTRY_MODES, isDmHardDenied } from "./domain/dm/dmEligibility";
export type { DmEligibilityFacts, DmEntryMode } from "./domain/dm/dmEligibility";
export { dmSecretBlockMessage, scanDmSecret } from "./domain/dm/dmSecretScan";
export type { DmSecretFinding, DmSecretKind } from "./domain/dm/dmSecretScan";
export {
  DM_MESSAGE_ACTION_WINDOW_MS,
  DM_QUICK_REACTIONS,
  DM_REACTION_MAX_LENGTH,
  dmMessageActionOpen,
  normalizeDmReactionEmoji,
} from "./domain/dm/messageActions";
export type { DmQuickReaction } from "./domain/dm/messageActions";
export {
  containsExternalLink,
  DM_NEW_ACCOUNT_MS,
  DM_PENDING_REQUEST_CAP,
  DM_REPORT_SPAM_THRESHOLD,
  DM_REQUEST_DAILY_LIMIT,
  DM_REQUEST_NEW_ACCOUNT_DAILY_LIMIT,
  DM_REQUEST_SPAM_SIGNALS,
  DM_REQUEST_USERNAME_AGE_MS,
  dmRequestDailyLimit,
  dmRequestGateSatisfied,
  dmRequestSpamSignal,
  requestFolderOf,
} from "./domain/dm/requestPolicy";
export type {
  DmRequestGateFacts,
  DmRequestQuotaFacts,
  DmRequestSpamFacts,
  DmRequestSpamSignal,
} from "./domain/dm/requestPolicy";
export {
  ACCOUNT_VALUE_TIERS,
  accountValueTierOf,
  type AccountValueTier,
} from "./domain/dm/requestReputation";
export { DM_SEND_BUCKET, fullTokenBucket, takeToken } from "./domain/dm/sendRateLimit";
export type { TokenBucket } from "./domain/dm/sendRateLimit";
export {
  DM_IMAGE_MAX_BYTES,
  DM_IMAGE_MIME_TYPES,
  DM_IMAGE_THUMB_WIDTH,
  DM_MAX_IMAGES,
  DM_MEDIA_UPLOAD_TTL_MS,
  dmImageMimeOf,
  sniffDmImage,
} from "./domain/dm/dmMedia";
export type { DmImageMime, DmImageType } from "./domain/dm/dmMedia";
export {
  DM_CARD_PAYLOAD_MAX_BYTES,
  DM_CARD_REF_MAX_LENGTH,
  DM_CARD_SUMMARY_MAX_LENGTH,
  DM_CARD_TITLE_MAX_LENGTH,
  dmCardPreviewOf,
  dmCardTargetOf,
  isUnpublishedStrategyCard,
  parseDmCard,
} from "./domain/dm/dmCard";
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
export { dmCardDerivedOf } from "./domain/calculators/dmCardView";
export type { DmCardDerived } from "./domain/calculators/dmCardView";
export * from "./domain/value-objects/dmProtocol";
export {
  acceptDirectRequest,
  clearDirectHistory,
  completeDmMediaUpload,
  createDmMediaUpload,
  deleteDirectRequest,
  directConversationWriteError,
  directMemberOf,
  directMembersViewOf,
  discardDmMediaUpload,
  DmError,
  inboxUpdateFor,
  isDirectPeerAccepted,
  liveMediaObjectKeys,
  markDirectRead,
  markMediaSwept,
  mediaSweepDue,
  memberSuspended,
  messageContextForOps,
  messageSnapshotForReport,
  moderateDirectMessageForOps,
  nextMediaSweepAt,
  normalizeDmBodyOrNull,
  openDirectConversationMember,
  peerReadStateOf,
  releaseAttachmentsBothCleared,
  sendDirectMessage,
  setMemberBlocked,
  setMemberReadReceipts,
  setMemberSuspended,
} from "./application/dm/directConversation";
export type { DmOpsMessageAction } from "./application/dm/directConversation";
export {
  editDirectMessage,
  reactToDirectMessage,
  unsendDirectMessage,
} from "./application/dm/dmMessageActions";
export type { DmMember, DmPeerReadState } from "./application/dm/directConversation";
export { DM_FANOUT_TOPIC, enqueueDmFanout } from "./application/dm/fanoutOutbox";
export type { DmFanoutPayload } from "./application/dm/fanoutOutbox";
export { perEnvelopeSink } from "./application/outboxSink";
export { SOCIAL_PROJECTION_MAX_ATTEMPTS } from "./application/outboxRetry";
export {
  dmAvailability,
  dmRequestFactsFromStanding,
  DmRequestGateError,
  DmRequestLimitedError,
  DmTermsRequiredError,
  DmUnavailableError,
  openDirectConversation,
} from "./application/dm/dmEntry";
export type {
  DirectConversationDirectory,
  DirectConversationHost,
  DmEntryDependencies,
  DmRequestDependencies,
} from "./application/dm/dmEntry";
export {
  createD1DirectConversationDirectory,
  listDirectConversationIds,
} from "./infrastructure/d1/d1DirectConversationDirectory";
export {
  applyInboxUpdate,
  inboxEntries,
  logInboxEntryChange,
  planInboxSync,
  readInboxEntry,
} from "./application/inbox/inboxProjection";
export {
  InboxActionError,
  mutedUntilOf,
  setInboxHidden,
  setInboxMuted,
  setInboxPinned,
} from "./application/inbox/inboxActions";
export {
  applyGroupMembership,
  applyGroupMention,
  GroupInboxActionError,
  groupInboxEntries,
  groupFramesSince,
  groupMentionPushTarget,
  joinedGroupRefs,
  markGroupChannelRead,
  readGroupEntry,
  setGroupMuted,
  setGroupNotify,
  setGroupPinned,
} from "./application/inbox/groupInbox";
export { groupChannelUnreads, groupInboxBadgeCount } from "./domain/calculators/groupInboxView";
export {
  consumeDailyQuota,
  DM_REQUEST_QUOTA_COUNTER,
  type DailyQuotaResult,
} from "./application/inbox/inboxDailyQuota";
export {
  DM_PUSH_DELAY_SECONDS,
  dmPushStillDue,
  inboxBadgeCount,
  isInboxEntryMuted,
  planDmPush,
  readAdvanced,
  type DmPushKind,
} from "./domain/dm/dmPushPolicy";
export {
  markInboxReadSyncQueued,
  noteInboxRead,
  takeInboxReadSync,
} from "./application/inbox/inboxReadSync";
export { INBOX_SCHEMA_MIGRATIONS } from "./infrastructure/sqlite/inbox/inboxMigrations";
export {
  appendChannelMessage,
  changedChannelMessagesSince,
  channelMessagesBetweenSeqs,
  editChannelMessage,
  findChannelMessageAttachment,
  findChannelMessageById,
  findChannelMessageBySeq,
  invalidateChannelReplicas,
  loadOlderChannelMessages,
  messageAttachmentObjectKeys,
  planChannelSync,
  setChannelMessageReaction,
  unsendChannelMessage,
} from "./application/sync/channelSync";
export type { AppendChannelMessageInput } from "./application/sync/channelSync";
export {
  CHANNEL_SCHEMA_MIGRATIONS,
  type SchemaMigration,
} from "./infrastructure/sqlite/migrations";
export {
  currentChannelSchemaVersion,
  migrateChannelSchema,
  SchemaMigrationError,
} from "./infrastructure/sqlite/migrate";
export { readChannelHead } from "./infrastructure/sqlite/channelHead";
export type {
  ChannelStorage,
  SqlCursor,
  SqlExecutor,
  SqlRow,
  SqlValue,
} from "./infrastructure/sqlite/sqlStorage";
// 群聊（ADR-0278 / ADR-0279，SIGLA-2289 曳光弹）：领域规则、协议、群 DO 用例与 schema、投影 outbox、领票、入口用例。
export { canActOnGroupMember, groupRoleRank, isGroupStaff } from "./domain/group/groupRoles";
export {
  GROUP_QUICK_REACTIONS,
  GROUP_REACTION_MAX_LENGTH,
  normalizeGroupReactionEmoji,
} from "./domain/group/groupReactions";
export {
  canReadGroupChannel,
  GROUP_POST_DENIALS,
  groupPostDenialOf,
} from "./domain/group/groupChannels";
export type { GroupPostDenial, GroupPostFacts, GroupReader } from "./domain/group/groupChannels";
// 群频道与角色管理（ADR-0278 §5 §6 §9，SIGLA-2308）：权限矩阵纯函数 + 群 DO 用例。
export {
  GROUP_CHANNEL_AUDIENCES,
  GROUP_CHANNEL_LIMIT,
  GROUP_CHANNEL_NAME_MAX_LENGTH,
  GROUP_CHANNEL_POST_POLICIES,
  GROUP_MEMBER_LIST_LIMIT,
  canAssignGroupRole,
  canDissolveGroup,
  canManageGroupModeration,
  canManageGroupSettings,
  canTransferGroupOwnership,
  groupChannelNameTaken,
  isGroupChannelAudience,
  isGroupChannelPostPolicy,
  isGroupRoleAssignment,
  normalizeGroupChannelName,
} from "./domain/group/management/groupManagement";
export type {
  GroupChannelAttributes,
  GroupChannelDenial,
  GroupRoleAssignment,
} from "./domain/group/management/groupManagement";
export {
  createGroupChannel,
  deleteGroupChannel,
  dissolveGroup,
  listGroupBans,
  renameGroup,
  canSetGroupIcon,
  setGroupDescription,
  setGroupIcon,
  setGroupMemberRole,
  transferGroupOwnership,
  updateGroupChannel,
} from "./application/group/management/groupManagement";
export {
  USER_GROUP_PURGE_PER_RUN,
  USER_GROUP_RETENTION_MS,
  purgeExpiredUserGroups,
} from "./application/group/management/groupRetention";
export type {
  ExpiredUserGroup,
  GroupRetentionDependencies,
  GroupTombstoneDependencies,
  GroupRetentionRegistry,
} from "./application/group/management/groupRetention";
export { createD1GroupRetention } from "./infrastructure/d1/d1GroupRetention";
export {
  CLIENT_MESSAGE_ID_PATTERN,
  GROUP_ID_PATTERN,
  groupChannelIdOf,
  groupIdOf,
  isGroupChannelId,
  isGroupId,
  normalizeGroupName,
  GROUP_DESCRIPTION_MAX_LENGTH,
  groupIconObjectKey,
  groupIconPath,
  normalizeGroupDescription,
} from "./domain/group/groupIdentity";
export * from "./domain/value-objects/groupProtocol";
export * from "./domain/value-objects/groupInboxProtocol";
export {
  advanceAutoGroupLifecycle,
  createUserGroup,
  groupHeadSnapshot,
  groupChannelAccess,
  groupHeadsFor,
  groupIsBanned,
  groupMemberRole,
  groupPreviewSnapshot,
  groupPurgeReady,
  groupReaderOf,
  groupViewFor,
  joinGroupMember,
  leaveGroupMember,
  materializeAutoGroup,
  presentGroupView,
  requestAutoGroupPurge,
} from "./application/group/groupAuthority";
export {
  type CreateUserGroupInput,
  type GroupChannelAccess,
  type GroupAuthorityView,
  type GroupHeadSnapshot,
  type GroupMemberSnapshotInput,
  type GroupPreview,
  type MaterializeAutoGroupInput,
} from "./application/group/groupAuthority";
export type { GroupOutcome } from "./application/group/groupOutcome";
// 群发送规则（ADR-0282 §1–§3，SIGLA-2302）：信任档、规则配置与判定、发送状态落库。
export {
  AUTO_GROUP_MODERATION,
  GROUP_SLOW_MODE_TIERS,
  USER_GROUP_MODERATION,
  groupAutoModAfterDenial,
  groupModerationRangeOf,
  groupDuplicateKeyOf,
  groupRateBucketAt,
  groupRateBucketLimits,
  groupRateRetryAfterSeconds,
  groupSendDecisionOf,
  normalizeGroupDuplicateText,
  parseGroupModerationConfig,
} from "./domain/group/groupSendRules";
export type {
  GroupDenialCounter,
  GroupModerationConfig,
  GroupRateBucketState,
  GroupSendDecision,
  GroupSendDenial,
  GroupSendFacts,
  GroupSendMemberFacts,
} from "./domain/group/groupSendRules";
// 群内处置（ADR-0278 §5 §8、ADR-0282 §4，SIGLA-2305）：权限矩阵纯函数、处置用例、审计与通知。
export {
  GROUP_ADMIN_TIMEOUT_MAX_SECONDS,
  GROUP_AUTOMOD_MUTE_SECONDS,
  GROUP_MODERATION_ACTIONS,
  GROUP_MODERATION_REASONS,
  GROUP_MODERATOR_TIMEOUT_MAX_SECONDS,
  foldGroupHeldMessage,
  groupModerationDenial,
  groupTimeoutLimitSeconds,
  groupTimeoutUntil,
  isGroupModerationReason,
} from "./domain/group/groupModeration";
export type {
  GroupModerationAction,
  GroupModerationActor,
  GroupModerationDenial,
  GroupModerationPermissionInput,
  GroupModerationReason,
} from "./domain/group/groupModeration";
export {
  applyGroupSocialSuspension,
  foldHeldForViewer,
  groupModerationActorOf,
  moderateGroupMember,
  moderateGroupMessage,
  setGroupSlowMode,
} from "./application/group/moderation/groupGovernance";
export {
  readGroupOpsDetail,
  readGroupOpsState,
  readGroupTombstoneSnapshot,
  setGroupBanned,
  setGroupOpsFlags,
} from "./application/group/moderation/groupOps";
export type {
  GroupOpsErrorCode,
  GroupOpsOutcome,
  GroupOpsProfileView,
  GroupOpsStaffView,
  GroupTombstoneSnapshot,
  SetGroupBannedInput,
  SetGroupOpsFlagsInput,
} from "./application/group/moderation/groupOps";
export * from "./domain/group/moderation/groupOps";
export type {
  GroupGovernanceError,
  GroupModerationActorInput,
  ModerateMemberInput,
  ModerateMemberOutcome,
  ModerateMessageInput,
  ModerateMessageOutcome,
  SetGroupSlowModeInput,
  SetGroupSlowModeOutcome,
} from "./application/group/moderation/groupGovernance";
export {
  queryGroupGovernanceAudit,
  withoutMessageSnapshot,
  readGroupGovernanceAudit,
  type GroupGovernanceAuditQuery,
  readGroupMemberNotices,
  recordAutoModTimeout,
  writeGroupGovernanceAudit,
  writeGroupMemberNotice,
} from "./application/group/moderation/groupGovernanceStore";
export type {
  GroupAuditInput,
  GroupGovernanceAuditView,
  GroupOpsAuditView,
} from "./application/group/moderation/groupGovernanceStore";
export {
  GROUP_NEW_MEMBER_ACCOUNT_AGE_MS,
  GROUP_TRUST_TIERS,
  GROUP_TRUST_TIER_TTL_MS,
  groupTrustTierSnapshotStale,
} from "./domain/group/groupTrustTier";
export type { GroupTrustTier } from "./domain/group/groupTrustTier";
// 社交身份（SIG-30）：信任档 / 撤权 / 规则同意 / 官方账号 / 运营判定 / HL 成交的唯一判据。
export {
  gateTrustTier,
  memberSnapshotFrom,
  observedTrustTier,
} from "./domain/standing/socialStanding";
export type { HlTradingFact, SocialStanding } from "./domain/standing/socialStanding";
export { createSocialStanding } from "./application/standing/socialStanding";
export type {
  HlTradingPort,
  SocialStandingIdentity,
  SocialStandingPorts,
  SocialAccountAge,
  SocialStandingService,
  UsernameState,
} from "./application/standing/socialStanding";
export { createHlTradingHistory } from "./infrastructure/hl/hlTradingHistory";
export {
  groupMemberSendStateOf,
  groupMemberTimedOutUntil,
  groupModerationConfig,
  noteGroupSendAccepted,
  noteGroupSendDenied,
  readGroupChannelSentAt,
  readGroupSendState,
  refreshGroupMemberSnapshot,
} from "./application/group/groupSendState";
export type {
  GroupMemberSendState,
  GroupSendStateSnapshot,
} from "./application/group/groupSendState";
// 自动群落地（ADR-0280，SIGLA-2298）：市场绑定解析、模板、按市场找群 / 首次加入即落地、D1 登记。
export {
  formatGroupMarketRef,
  groupKeyOrigin,
  groupKeyVirtualProfile,
  groupMarketLabelOf,
  marketsBoundToGroupKey,
  parseGroupMarketRef,
  resolveMarketGroup,
} from "./domain/group/groupMarketBinding";
export type {
  GroupMarketRef,
  GroupMarketUniverse,
  GroupOutcomeSeries,
  ResolvedMarketGroup,
} from "./domain/group/groupMarketBinding";
export {
  AUTO_GROUP_TEMPLATE_FIELDS,
  AUTO_GROUP_TEMPLATE_KINDS,
  BUILT_IN_AUTO_GROUP_TEMPLATES,
  autoGroupFieldSliceOf,
  autoGroupOverriddenFieldIds,
  autoGroupTemplateFieldOf,
  effectiveAutoGroupTemplate,
  parseAutoGroupOverrides,
  parseAutoGroupOverridesInput,
  setAutoGroupOverrideField,
  validateAutoGroupTemplateBody,
} from "./domain/group/autoGroupTemplate";
export type {
  AutoGroupFieldAppliesTo,
  AutoGroupTemplate,
  AutoGroupTemplateBody,
  AutoGroupTemplateError,
  AutoGroupTemplateField,
  AutoGroupTemplateKind,
  AutoGroupTemplateOverrides,
  AutoGroupTemplateValues,
} from "./domain/group/autoGroupTemplate";
export {
  PLATFORM_BLOCKED_TERM_ENTRIES,
  PLATFORM_BLOCKED_TERM_KINDS,
  PLATFORM_BLOCKED_TERM_SYSTEM,
  PLATFORM_PATTERN_MAX_LENGTH,
  PLATFORM_TERM_ENTRY_LIMIT,
  checkPlatformBlockedTerm,
  parsePlatformBlockedTermEntries,
  regexHasNestedRepeat,
  validatePlatformBlockedTerms,
} from "./domain/group/groupBlockedTerms";
export type {
  PlatformBlockedTermCheck,
  PlatformBlockedTermEntry,
  PlatformBlockedTermError,
  PlatformBlockedTermKind,
  PlatformBlockedTermListResult,
  PlatformBlockedTermSampleResult,
} from "./domain/group/groupBlockedTerms";
export {
  PLATFORM_BLOCKED_LINK_HOSTS,
  PLATFORM_LINK_HOSTS,
  PLATFORM_LINK_HOST_LIMIT,
  PLATFORM_LINK_WHITELIST_VERSION,
  isPlatformBlockedLinkHost,
  normalizeGroupLinkHost,
  validatePlatformLinkHosts,
} from "./domain/group/groupLinks";
export type { PlatformLinkHostListResult } from "./domain/group/groupLinks";
export { createMarketGroups } from "./application/group/marketGroupEntry";
// 运营台群查询（SIGLA-2345）：群键 / 市场 / 群 ID 三种查法，含虚群与墓碑。
export { searchOpsGroups } from "./application/group/moderation/opsGroupSearch";
export {
  mergeOpsGroupKey,
  moveOpsGroupBindings,
  OpsGroupCollapseError,
} from "./application/group/moderation/opsGroupBindings";
export type {
  OpsGroupBindingDependencies,
  OpsGroupBindingError,
} from "./application/group/moderation/opsGroupBindings";
export { readOpsGroupKeyAudit } from "./application/group/moderation/opsGroupKeyAudit";
export type { OpsGroupKeyAuditItem } from "./application/group/moderation/opsGroupKeyAudit";
export { createD1OpsAccessSubjects } from "./infrastructure/d1/d1OpsAccessSubjects";
export type { OpsAccessAbout, OpsAccessSubjects } from "./infrastructure/d1/d1OpsAccessSubjects";
export type {
  OpsGroupListRow,
  OpsGroupSearchDependencies,
} from "./application/group/moderation/opsGroupSearch";
export type {
  AutoGroupRegistry,
  MarketGroupsDependencies,
  MarketGroupsService,
} from "./application/group/marketGroupEntry";
// 公开群发现（ADR-0284 §4 §5，SIGLA-2301）：群搜索 + 群目录（读 D1 的 group_directory 投影）。
export {
  GroupDiscoveryError,
  GROUP_SEARCH_LIMIT,
  readGroupDirectory,
  searchGroups,
} from "./application/group/groupDiscovery";
export type {
  GroupDiscoveryDependencies,
  GroupDiscoveryRepository,
} from "./application/group/groupDiscovery";
export {
  GROUP_ACTIVITY_WINDOW_MS,
  GROUP_DIRECTORY_COMMUNITY_MIN_AGE_MS,
  GROUP_DIRECTORY_COMMUNITY_MIN_MEMBERS,
  GROUP_DIRECTORY_HOT_LIMIT,
  GROUP_DIRECTORY_SECTION_LIMIT,
  communityDirectoryEligible,
  compareGroupSearchRows,
  groupSearchMatches,
  groupSearchQueryTooShort,
  liveMessages24h,
  normalizeGroupSearchText,
} from "./domain/group/groupDiscovery";
export { createD1GroupDiscovery } from "./infrastructure/d1/d1GroupDiscovery";
export {
  createD1SystemNotifications,
  SYSTEM_NOTIFICATION_PAGE_SIZE,
} from "./infrastructure/d1/d1SystemNotifications";
export type { SystemNotificationStore } from "./infrastructure/d1/d1SystemNotifications";
export {
  createD1GroupMemberList,
  readGroupAdminIds,
  readGroupMembershipRoles,
} from "./infrastructure/d1/d1GroupMemberList";
export {
  setGroupApprovalRequired,
  setGroupVisibility,
} from "./application/group/access/groupVisibility";
export type { GroupVisibilityChange } from "./application/group/access/groupVisibility";

export {
  GROUP_MEMBER_PAGE_SIZE,
  groupMemberSearchPrefix,
  listGroupMemberPage,
} from "./application/group/management/groupMemberList";
export type { GroupMemberListPorts } from "./application/group/management/groupMemberList";
export {
  createD1GroupTombstoneStore,
  createD1OpsGroupReader,
} from "./infrastructure/d1/d1OpsGroups";
export type {
  GroupTombstoneStore,
  OpsGroupBinding,
  OpsGroupReader,
  OpsGroupTombstone,
  OpsGroupName,
} from "./infrastructure/d1/d1OpsGroups";
export {
  AUTO_GROUP_PURGE_PER_RUN,
  reconcileAutoGroups,
} from "./application/group/autoGroupReconcile";
export type {
  AutoGroupReconcileDependencies,
  AutoGroupReconcileHost,
  AutoGroupReconcileRegistry,
  AutoGroupReconcileResult,
  ExpiredAutoGroup,
  LandedAutoGroup,
} from "./application/group/autoGroupReconcile";
export {
  AUTO_GROUP_GRACE_MS,
  AUTO_GROUP_RETENTION_MS,
  autoGroupLifecycleStep,
} from "./domain/group/autoGroupLifecycle";
export type {
  AutoGroupLifecycleInput,
  AutoGroupLifecycleState,
  AutoGroupLifecycleStep,
} from "./domain/group/autoGroupLifecycle";
export {
  groupMarketTradable,
  recurringSeriesGroupKey,
  recurringSeriesMarkets,
} from "./domain/group/groupMarketBinding";
export {
  AUTO_GROUP_TEMPLATE_TTL_MS,
  BindingConflictError,
  clearAutoGroupTemplateCache,
  createD1AutoGroupBindingOps,
  createD1AutoGroupBoundMarkets,
  createD1AutoGroupReconcile,
  createD1AutoGroupRegistry,
  createD1AutoGroupTemplates,
} from "./infrastructure/d1/d1AutoGroups";
export type { AutoGroupBindingOps } from "./infrastructure/d1/d1AutoGroups";
export {
  groupBindingDenialOf,
  isRecurringSeriesGroupKey,
} from "./domain/group/moderation/groupBindingRules";
export type {
  GroupBindingAction,
  GroupBindingDenial,
  GroupBindingTargetState,
} from "./domain/group/moderation/groupBindingRules";
export {
  GROUP_CONFIG_CACHE_TTL_MS,
  clearGroupConfigCache,
  createD1GroupConfig,
} from "./infrastructure/d1/d1GroupConfig";
export type {
  ConfigVersionMeta,
  GroupConfigStore,
  PlatformBlockedTermSet,
  PlatformLinkAllowlist,
} from "./infrastructure/d1/d1GroupConfig";
export {
  configureGroupPlatform,
  createOfficialGroup,
  readGroupAutoConfig,
  readGroupConfigAudit,
  setGroupModerator,
  OFFICIAL_GROUP_INITIAL_CHANNEL_LIMIT,
  setGroupRedirect,
  setGroupTemplateOverride,
  setOfficialGroupIcon,
} from "./application/group/moderation/groupConfig";
export type {
  CreateOfficialGroupInput,
  OfficialGroupChannelInput,
  GroupAutoConfigView,
  GroupConfigErrorCode,
  GroupConfigOutcome,
} from "./application/group/moderation/groupConfig";
export {
  findGroupMessage,
  groupMessagesBefore,
  postGroupMessage,
} from "./application/group/groupMessages";
export {
  appendGroupLinkHostForGroup,
  removeGroupLinkHostForGroup,
  groupContentFactsOf,
  groupJoinRateOf,
  groupLinksOf,
  groupModerationSettingsView,
  maybeAutoEnableGroupRaid,
  readGroupBlockedTerms,
  readGroupLinkHosts,
  readGroupRaidState,
  replaceGroupBlockedTermsForGroup,
  setGroupRaidMode,
} from "./application/group/groupModerationSettings";
export type {
  GroupModerationWriteResult,
  GroupRaidNotice,
  GroupRaidState,
} from "./application/group/groupModerationSettings";
export type {
  PostGroupMessageInput,
  PostGroupMessageResult,
  PostGroupMessageStats,
} from "./application/group/groupMessages";
// 群消息动作（SIGLA-2292）：编辑 / 删除 / 表情 / 置顶，全部跑在群 DO 存储上。
export {
  editGroupMessage,
  groupPinsFor,
  groupPinsOf,
  reactToGroupMessage,
  setGroupPin,
  unsendGroupMessage,
} from "./application/group/groupMessageActions";
export type {
  GroupMessageActionOutcome,
  GroupPinOutcome,
} from "./application/group/groupMessageActions";
export { GROUP_MENTION_TOPIC } from "./application/group/groupMentionOutbox";
export type { GroupMentionPayload } from "./application/group/groupMentionOutbox";
export { GROUP_PROJECTION_TOPIC } from "./application/group/groupProjectionOutbox";
export type {
  GroupInboxMembershipProjection,
  GroupProjection,
} from "./application/group/groupProjectionOutbox";
export { createGroupEntry } from "./application/group/entry/groupEntry";
export type {
  GroupEntryService,
  GroupEntryServiceDependencies,
} from "./application/group/entry/groupEntry";
export { createGroupViewPresenter } from "./application/group/entry/groupViewPresenter";
export type {
  GroupViewPresenter,
  GroupViewPresenterPorts,
} from "./application/group/entry/groupViewPresenter";

// 私密群进群（ADR-0278 §7，SIGLA-2307）：邀请链接、入群申请、群邀请与 `all` 摘要队列。
export {
  createGroupInviteLink,
  decideGroupJoinRequest,
  groupInvitationOf,
  groupInviteLinksOf,
  groupInvitePreview,
  groupJoinRequestsOf,
  groupInvitationPrecheck,
  groupStaffRoleOf,
  inviteGroupMember,
  joinGroupViaInvite,
  respondGroupInvitation,
  revokeGroupInviteLink,
} from "./application/group/access/groupInvites";
export type { GroupInvitationDelivery } from "./application/group/access/groupInvites";
export { createGroupInvites } from "./application/group/access/groupInviteService";
export { createGroupModeration } from "./application/group/moderation/groupModerationService";
// 群管理 / 群内容（SIG-42）：改群资料、图标、成员 / 封禁、频道、任免、转让、解散；历史、置顶、发言者、群图片、WS 接入。
export {
  createGroupManagement,
  GROUP_ICON_CACHE_CONTROL,
} from "./application/group/management/groupManagementService";
export type {
  GroupImageRejection,
  GroupImageScan,
  GroupImageScanRejection,
  GroupObjectStore,
} from "./application/ports/groupImageStorage";
export type {
  GroupManagementDependencies,
  GroupManagementHost,
  GroupManagementService,
  GroupProfilePatch,
} from "./application/group/management/groupManagementService";
export { createGroupContent } from "./application/group/content/groupContentService";
export type {
  GroupContentDependencies,
  GroupContentHost,
  GroupContentService,
  GroupHistoryBody,
  GroupMediaUploadError,
  GroupSnapshotCache,
  GroupSocketConnection,
} from "./application/group/content/groupContentService";
// 处置记录与申诉撤销（SIG-42，从壳搬来）。
export { createDispositionRecords } from "./application/moderation/dispositionRecords";
export type {
  DispositionAuthorities,
  DispositionInput,
  DispositionRecordsService,
  DispositionReviewer,
  DispositionStore,
} from "./application/moderation/dispositionRecords";
export { createD1DispositionStore } from "./infrastructure/d1/d1Dispositions";
export type {
  GroupAppealEntry,
  GroupModerationDependencies,
  GroupModerationHost,
  GroupModerationService,
  GroupModerationWriteError,
  GroupReportReceipt,
  GroupStaffDispositionInput,
  StaffInput,
} from "./application/group/moderation/groupModerationService";
export type {
  GroupInviteIndex,
  GroupInvitesDependencies,
  GroupInvitesService,
  GroupInviteUserCard,
} from "./application/group/access/groupInviteService";
export {
  flushDueGroupDigests,
  GROUP_DIGEST_TOPIC,
  groupAllSubscribers,
  nextGroupDigestAt,
  pendingGroupDigests,
  recordGroupDigestMessage,
  setGroupAllSubscription,
} from "./application/group/access/groupDigest";
export type {
  GroupDigestPayload,
  GroupDigestQueueItem,
} from "./application/group/access/groupDigest";
export {
  admitGroupMember,
  admitGroupMemberInTransaction,
  projectGroupMembership,
} from "./application/group/groupAuthority";
export {
  GROUP_DIGEST_WINDOW_MS,
  GROUP_INVITE_TTL_MS,
  GROUP_INVITE_TTLS,
  GROUP_INVITE_USE_LIMITS,
  groupDigestDue,
  groupInviteExpiryOf,
  groupInviteLinkRejection,
  groupInvitePolicyAllows,
  isGroupInviteTtl,
} from "./domain/group/groupInvites";
export type { GroupInviteLinkRejection, GroupInviteTtl } from "./domain/group/groupInvites";
export {
  applyGroupDigest,
  applyGroupInvitation,
  groupDigestPushTarget,
  removeGroupInvitation,
} from "./application/inbox/groupInbox";
export type { GroupDigestResult, GroupInvitationResult } from "./application/inbox/groupInbox";

export type { GroupAdmitDecision, GroupHost } from "./application/group/entry/groupEntry";
export {
  GROUP_TICKET_TTL_MS,
  signGroupTicket,
  verifyGroupTicket,
} from "./infrastructure/ticket/groupTicket";
export type { GroupTicketClaims } from "./infrastructure/ticket/groupTicket";
export {
  applyGroupProjection,
  createD1GroupInviteIndex,
  createD1GroupMembershipReader,
  listGroupMembershipIds,
} from "./infrastructure/d1/d1GroupProjections";
export type { GroupMembershipReader } from "./infrastructure/d1/d1GroupProjections";
export { GROUP_SCHEMA_MIGRATIONS } from "./infrastructure/sqlite/group/groupMigrations";
// 群扇出扩容（ADR-0279 §2，SIGLA-2291）：分片数 / 分配 / 合批窗口纯函数、群 DO 的分片名册、合批器。
export {
  assignGroupFanoutShard,
  GROUP_FANOUT_BATCH_MS,
  GROUP_FANOUT_MAX_SHARDS,
  GROUP_FANOUT_REPORT_INTERVAL_MS,
  GROUP_FANOUT_SHARD_CAPACITY,
  GROUP_SUBMIT_BATCH_MS,
  groupBatchFlushDelay,
  groupFanoutShardCount,
  groupVisitorPollRequired,
} from "./domain/group/groupFanout";
export { createGroupFanoutRoster } from "./application/group/groupFanoutRoster";
export type {
  GroupFanoutRoster,
  GroupShardConnections,
} from "./application/group/groupFanoutRoster";
export { createGroupBatcher } from "./application/group/groupBatcher";
export type { GroupBatcher } from "./application/group/groupBatcher";
// 群图片（SIGLA-2294，PRD §E）：上传票据、附件、对象删除 outbox、会话读与签名公开读。
export {
  ackGroupMediaDelete,
  completeGroupMediaUpload,
  createGroupMediaUpload,
  discardGroupMediaUpload,
  dueGroupMediaDeletes,
  failGroupMediaDelete,
  groupMediaObjectFor,
  groupMediaSigningTargets,
  nextGroupMediaWorkAt,
  sweepExpiredGroupUploads,
} from "./application/group/groupMedia";
export type {
  GroupMediaSigningTarget,
  GroupMediaUploadOutcome,
} from "./application/group/groupMedia";
export {
  groupMediaObjectKeyOfRef,
  groupMediaPath,
  groupMediaPublicMaxAgeSeconds,
  groupMediaRefOf,
  groupMediaUrlExpiry,
} from "./domain/group/groupMedia";
export type { GroupMessageModeration } from "./domain/group/groupMedia";
export { signGroupMediaUrl, verifyGroupMediaUrl } from "./infrastructure/ticket/groupMediaUrl";
// 群热窗口归档到 R2（SIGLA-2296，ADR-0279 §6 §7）：封段、抹除重写、冷历史读。
export {
  GROUP_ARCHIVE_SEGMENT_MAX_SEQS,
  GROUP_ARCHIVE_SEGMENT_SPAN_MS,
  GROUP_HOT_BYTES_LIMIT,
  GROUP_HOT_WINDOW_MS,
  groupArchiveDueAt,
  groupArchiveErasuresOf,
  groupArchiveSegmentKey,
  groupArchiveSegmentOf,
  redactGroupArchivedMessages,
} from "./domain/group/groupArchive";
export type {
  GroupArchivedAttachment,
  GroupArchivedMessage,
  GroupArchiveReadPlan,
  GroupArchiveSenderErasure,
  GroupArchiveSeqErasure,
} from "./domain/group/groupArchive";
export {
  beginGroupArchiveSegment,
  commitGroupArchiveRewrite,
  commitGroupArchiveSegment,
  GROUP_ARCHIVE_OLD_OBJECT_GRACE_MS,
  GROUP_ARCHIVE_WORK_PER_ALARM,
  groupArchivedSegmentKeyOf,
  groupHistoryFor,
  groupMessageArchived,
  nextGroupArchiveAt,
  nextGroupArchiveRewrite,
} from "./application/group/groupArchive";
export type { GroupArchiveSegmentWork, GroupHistoryResult } from "./application/group/groupArchive";
export {
  eraseGroupMessage,
  eraseGroupUser,
  unsendArchivedGroupMessage,
} from "./application/group/groupArchiveErasure";
export type { GroupErasureOutcome } from "./application/group/groupArchiveErasure";
export { readGroupArchivePage } from "./application/group/groupArchiveHistory";
export type { GroupArchiveReader } from "./application/group/groupArchiveHistory";
export {
  decodeGroupArchiveSegment,
  encodeGroupArchiveSegment,
} from "./infrastructure/archive/groupArchiveCodec";

// 私信设置 / 屏蔽编排（SIG-130）。
export { listMyBlockedUserIds, updateDmSettings } from "./application/dm/dmSettings";
export type { DmSettingsDependencies } from "./application/dm/dmSettings";
// 运营台读用户 / 举报的社交侧事实（SIG-130，ADR-0283）。
export { opsUserSocialSummary } from "./application/ops/opsUserSocial";
export type {
  OpsUserSocialDependencies,
  OpsUserSocialSummary,
} from "./application/ops/opsUserSocial";
export { createD1OpsUserSocialReader } from "./infrastructure/d1/d1OpsUserSocial";
export type {
  OpsReportOutcomeRow,
  OpsReportRow,
  OpsUserSocialReader,
} from "./infrastructure/d1/d1OpsUserSocial";
