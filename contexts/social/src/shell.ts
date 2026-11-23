/**
 * social context 的 `/shell` 门：壳（apps/web / apps/mobile）**非渲染代码**专用的 React-free 消费面（ADR-0341 §1）。
 * SIG-112 把包根收窄到 §5 形态时，壳在用的 domain 常量 / 错误类 / 纯函数 / 协议编解码迁到此处。
 */

export {
  DIRECT_CHAT_CARD_KINDS,
  directChatAttachmentsOf,
  directChatCardOf,
} from "./application/dm/directChatView";

export { inboxEntryUnreadCount } from "./application/inbox/inboxState";

export { isInboxPinLimitError } from "./application/ports/dmTransport";

export { dmCardDerivedOf } from "./domain/calculators/dmCardView";

export { groupChannelGlyph, groupChannelReadOnly } from "./domain/calculators/groupChannelBar";

export {
  groupDirectoryViewOf,
  groupDiscoveryActivityOf,
  groupDiscoveryAvatarOf,
  groupDiscoveryJoined,
  groupDiscoveryOfficialChip,
  marketGroupPreviewRowsOf,
  marketGroupSummaryAvatarOf,
} from "./domain/calculators/groupDiscoveryView";

export {
  groupActivityAt,
  groupEffectiveNotify,
  groupLatestMessageAt,
  groupMentionPushDue,
  lastReadChannelId,
} from "./domain/calculators/groupInboxView";

export { groupListAvatarOf, marketGroupAvatarOf } from "./domain/calculators/groupListAvatar";

export {
  groupInviterLookupId,
  groupInviterNameOf,
  groupListRowStateOf,
  groupNotifyLevelsFor,
} from "./domain/calculators/groupListRow";

export {
  groupMessageTombstoneOf,
  groupPinPreviewOf,
} from "./domain/calculators/groupMessageDisplay";

export {
  groupAppealSummaryOf,
  groupFlagOf,
  groupPageGateOf,
  groupPageIsBare,
  groupSystemBannersOf,
} from "./domain/calculators/groupPageGate";

export {
  formatGroupRetryCountdown,
  groupRejectionHidesBody,
} from "./domain/calculators/groupSendRejection";

export {
  groupBlockedTermDraftIssueOf,
  groupInviteLinkStatusOf,
  groupLinkHostDraftIssueOf,
  groupMemberActionsOf,
  groupMemberGroupsOf,
  groupMuteDurationsOf,
  groupReportCardsOf,
  groupReportTargetOf,
  groupRuleLinesOf,
  groupSecondsUntil,
  groupSettingsAbilitiesOf,
  groupSettingsSectionOf,
  groupSettingsSectionsOf,
  groupTimeoutSecondsOf,
} from "./domain/calculators/groupSettingsPanel";

export { groupActiveTimeoutUntil } from "./domain/calculators/groupThreadStatus";

export { isSameLocalDay } from "./domain/calculators/localDay";

export { marketGroupMembershipOf } from "./domain/calculators/marketGroupPreview";

export { dmCardTargetOf, isUnpublishedStrategyCard } from "./domain/dm/dmCard";

export { dmLinkHostOf } from "./domain/dm/dmLinks";

export { DM_IMAGE_MAX_BYTES, DM_MAX_IMAGES } from "./domain/dm/dmMedia";

export { dmModerationDisplayOf } from "./domain/dm/dmModerationView";

export { isInboxEntryMuted, planDmPush, readAdvanced } from "./domain/dm/dmPushPolicy";

export { DM_REPORT_REASONS } from "./domain/dm/dmReports";

export { scanDmSecret } from "./domain/dm/dmSecretScan";

export { DM_QUICK_REACTIONS } from "./domain/dm/messageActions";

export { GROUP_QUICK_REACTIONS } from "./domain/group/groupReactions";

export { accountValueTierOf } from "./domain/dm/requestReputation";

export { GROUP_BLOCKED_TERM_LIMIT } from "./domain/group/groupBlockedTerms";

export { groupSearchQueryTooShort } from "./domain/group/groupDiscovery";

export {
  GROUP_DESCRIPTION_MAX_LENGTH,
  isGroupChannelId,
  isGroupId,
  normalizeGroupName,
} from "./domain/group/groupIdentity";

export { GROUP_INVITE_TTLS } from "./domain/group/groupInvites";

export { GROUP_LINK_HOST_LIMIT, PLATFORM_LINK_HOSTS } from "./domain/group/groupLinks";

export { groupMentionCandidateMatches } from "./domain/group/groupMentions";
export { groupCanMentionAll, groupMentionCandidateIds } from "./domain/group/groupMentions";

export { isGroupStaff } from "./domain/group/groupRoles";

export { GROUP_SLOW_MODE_TIERS } from "./domain/group/groupSendRules";

export { parseReportEvidence } from "./domain/reports/contentReports";

export { APPEAL_MESSAGE_MAX_LENGTH } from "./domain/reports/dispositions";

export { REPORT_REASONS } from "./domain/social.types";

export { GROUP_NAME_MAX_LENGTH } from "./domain/socialRules";

export { isDmPolicy } from "./domain/socialSettings";

export { DM_MUTE_FOREVER_UNTIL } from "./domain/value-objects/dmProtocol";

export {
  closeDmCardShare,
  openDmCardShare,
  queueDmCardForGroup,
  queueDmCardForPeer,
} from "./application/dm/dmCardShareStore";

export { dmOpenKey } from "./application/dm/dmOpenKey";

export { createSocialGroupClient } from "./infrastructure/client/groupClient";

export { createSocialDmClient } from "./infrastructure/client/socialClient";

export { createGroupSpeakerPositionReader } from "./infrastructure/hl/groupSpeakerPositions";

// 群处置通知的时刻格式（纯函数，两壳共用）。
export { dayLabel, decisionTimeOf, untilLabel } from "./headless/group/groupNoticeTime";

// 分享卡片载荷的构造（订单 / 行情 / Bot run）。
export { botRunDmCardOf, marketDmCardOf, orderDmCardOf } from "./domain/dm/dmCardDrafts";

// 分享卡片入口（纯动作，不绑 runtime / 登录态）。
export { shareDmCard } from "./application/dm/shareDmCard";
