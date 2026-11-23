// 群聊（ADR-0279 §2 / §3 / §7，SIGLA-2289 曳光弹、SIGLA-2291 扩容）：HTTP 建群 / 加入 / 退出 / 领票 / 补拉历史，分片 WS 的帧与
// RPC。线上形状在 `@sigla/social/contract`（ADR-0319），这里从契约派生 domain / 两壳用的类型名，外加群聊的领域常量与纯函数。
// 连分片时不下发历史：hello 只给各频道的最新序号，客户端与本地副本比出缺口后走 HTTP keyset 补拉；一条连接只对
// 「正在看的频道」（`watch`）收全文，本群其它频道只收 head；在线数按 5 秒节拍下发。

import {
  GROUP_BATCH_FRAME,
  GROUP_CASHTAG_ENTITY_LIMIT,
  GROUP_HELLO_FRAME,
  GROUP_HTTP_ERRORS,
  GROUP_MENTION_ENTITY_LIMIT,
  GROUP_MESSAGE_CHANGE_FRAME,
  GROUP_NOTICE_FRAME,
  GROUP_ONLINE_FRAME,
  GROUP_PINS_FRAME,
  GROUP_PROFILE_FRAME,
  GROUP_REVOKED_FRAME,
  GROUP_RPC_ERROR_VALUES,
  GROUP_RPC_FRAME,
  GROUP_RPC_METHOD_VALUES,
  GROUP_RPC_RESULT_FRAME,
  GROUP_TICKET_WS_PROTOCOL,
  MARKET_GROUPS_BATCH_MAX,
  type connectGroupEndpoint,
  type createGroupChannelEndpoint,
  type createGroupEndpoint,
  type createGroupInviteLinkEndpoint,
  type decideGroupAppealEndpoint,
  type EndpointWire,
  type groupAppealReviewViewSchema,
  type groupAppealsEndpoint,
  type groupAttachmentViewSchema,
  type groupBansEndpoint,
  type groupBanViewSchema,
  type groupBatchFrameSchema,
  type groupCashtagEntitySchema,
  type groupChannelHeadSchema,
  type groupChannelViewSchema,
  type groupClientFrameSchema,
  type groupDirectoryEndpoint,
  type groupDiscoveryEntrySchema,
  type groupHelloFrameSchema,
  type groupHistoryEndpoint,
  type groupInvitationPrecheckEndpoint,
  type groupInvitationViewSchema,
  type groupInviteLinkViewSchema,
  type groupInvitePreviewEndpoint,
  type groupJoinRateSnapshotSchema,
  type groupJoinRequestViewSchema,
  type groupLinkEntitySchema,
  type groupMediaUploadResponseSchema,
  type groupMembersEndpoint,
  type groupMemberViewSchema,
  type groupMentionEntitySchema,
  type groupMessageChangeFrameSchema,
  type groupMessageViewSchema,
  type groupModerationSettingsViewSchema,
  type groupNoticeFrameSchema,
  type groupNoticeViewSchema,
  type groupOnlineFrameSchema,
  type groupPersonCardSchema,
  type groupPinsEndpoint,
  type groupPinsFrameSchema,
  type groupPinViewSchema,
  type groupProfileFrameSchema,
  type groupRaidViewSchema,
  type groupReactionViewSchema,
  type groupReplyRefSchema,
  type groupReportHandledViewSchema,
  type groupReportsEndpoint,
  type groupReportViewSchema,
  type groupRevokedFrameSchema,
  type groupRpcParams,
  type groupRpcResultFrameSchema,
  type groupSpeakersEndpoint,
  type groupViewSchema,
  type joinByInviteEndpoint,
  type joinGroupEndpoint,
  type joinMarketGroupEndpoint,
  type leaveGroupEndpoint,
  type marketGroupPreviewMessageSchema,
  type marketGroupResponseSchema,
  type marketGroupsEndpoint,
  type marketGroupStateSchema,
  type marketGroupSummarySchema,
  type moderateGroupMemberEndpoint,
  type moderateGroupMessageEndpoint,
  type myAppealsEndpoint,
  type reportGroupEndpoint,
  type reportReceiptSchema,
  type RequestWire,
  type resolveGroupReportEndpoint,
  type searchGroupsEndpoint,
  type setGroupMemberRoleEndpoint,
  type setGroupSlowModeEndpoint,
  type socialSystemNotificationsEndpoint,
  type socialSystemNotificationViewSchema,
  type submitAppealEndpoint,
  type updateGroupChannelEndpoint,
  type Wire,
} from "../../contract";

// 群搜索的最小查询长度属于发现规则（ADR-0284 §4），在协议文件里再导出给两壳用。
export { GROUP_SEARCH_MIN_QUERY_LENGTH } from "../group/groupDiscovery";

export {
  GROUP_BATCH_FRAME,
  GROUP_CASHTAG_ENTITY_LIMIT,
  GROUP_HELLO_FRAME,
  GROUP_HTTP_ERRORS,
  GROUP_MENTION_ENTITY_LIMIT,
  GROUP_MESSAGE_CHANGE_FRAME,
  GROUP_NOTICE_FRAME,
  GROUP_ONLINE_FRAME,
  GROUP_PINS_FRAME,
  GROUP_PROFILE_FRAME,
  GROUP_REVOKED_FRAME,
  GROUP_RPC_FRAME,
  GROUP_RPC_RESULT_FRAME,
  GROUP_TICKET_WS_PROTOCOL,
  MARKET_GROUPS_BATCH_MAX,
};

// ── HTTP：入口 / 邀请 ──

/** `POST /api/social/v1/groups { name }`：建一个自建群。 */
export type GroupCreateResponse = EndpointWire<typeof createGroupEndpoint>;

/** `POST …/groups/:groupId/join`：幂等，已是成员原样回角色。 */
export type GroupJoinResponse = EndpointWire<typeof joinGroupEndpoint>;

/** 建群可见性（ADR-0278 §2 §7）：公开群直接加入；私密群只能经邀请链接进，可要求审批（仅私密群有意义）。 */
export type GroupCreateInput = Omit<RequestWire<typeof createGroupEndpoint>, "name">;

/** 一条邀请链接（ADR-0278 §7）：admin 创建 / 撤销；群里只在管理面板可见。 */
export type GroupInviteLinkView = Wire<typeof groupInviteLinkViewSchema>;

/** `POST …/groups/:groupId/invite-links`：过期档 + 次数档。 */
export type GroupInviteLinkCreateInput = Omit<
  RequestWire<typeof createGroupInviteLinkEndpoint>,
  "groupId"
>;

/** `GET …/groups/invite-links/:token`：邀请链接落地页的公开预览（`valid = false` 时 `error` 给原因）。 */
export type GroupInvitePreview = EndpointWire<typeof groupInvitePreviewEndpoint>;

/** `POST …/groups/invite-links/:token/join`：直接入群或生成入群申请（群开了「需要审批」）。 */
export type GroupInviteJoinResponse = EndpointWire<typeof joinByInviteEndpoint>;

/** 入群申请（ADR-0278 §7）：只出现在群管理面板，不进申请人的会话列表。 */
export type GroupJoinRequestView = Wire<typeof groupJoinRequestViewSchema>;

/** 列表里随行带的公开资料摘要（用户名 + 公开昵称；头像仍由壳按 userId 取公开卡片）。 */
export type GroupPersonCard = Wire<typeof groupPersonCardSchema>;

/**
 * `GET …/groups/:groupId/invitations/precheck?userId=`（SIGLA-2329）：邀请指定用户前的预检，不落任何状态。
 * 我不是成员时不回预检结果：公开群 403 `FORBIDDEN`、私密群 404 `GROUP_NOT_FOUND`（不泄露存在性）。
 */
export type GroupInvitationPrecheck = EndpointWire<typeof groupInvitationPrecheckEndpoint>;
export type GroupInvitationPrecheckReason = NonNullable<GroupInvitationPrecheck["reason"]>;

/** 群邀请（ADR-0278 §7）：成员邀请指定用户，接受才入群；接受方在 Requests 分区看到。 */
export type GroupInvitationView = Wire<typeof groupInvitationViewSchema>;

/** 群邀请的有效期：7 天（与消息请求同量级，避免 Requests 里堆陈年邀请）。 */
export const GROUP_INVITATION_TTL_MS = 7 * 86_400_000;

// ── HTTP：市场群 / 发现 ──

/**
 * 一个市场的群（ADR-0280 §4 / ADR-0284 §1）：`virtual` = 有资格但还没人加入（`groupId` 为 null）；`active` / `archived` =
 * 已落地；`none` = 市场不可交易 / 不存在。预览三字段（在线数 / 最新 3 条 / headSeq）旧服务端缺省，壳按 0 / 空容忍。
 */
export type MarketGroupResponse = Wire<typeof marketGroupResponseSchema>;

/** 嵌入预览里的一条消息（ADR-0284 §1）：发送者 + 当时的群角色 + 120 字正文 + 时间。 */
export type MarketGroupPreviewMessage = Wire<typeof marketGroupPreviewMessageSchema>;

/** 嵌入预览的拉取节拍（ADR-0284 §1：只在预览可见时每 10 秒拉一次）。 */
export const MARKET_GROUP_PREVIEW_POLL_MS = 10_000;

/** 整个预览响应的边缘缓存时长（ADR-0284 §1：热门币每个机房每 5 秒至多回源一次）。 */
export const MARKET_GROUP_PREVIEW_CACHE_SECONDS = 5;
export type MarketGroupState = Wire<typeof marketGroupStateSchema>;

/** `POST /api/social/v1/market-groups/:market/join`：虚群首次加入即落地（幂等）；`materialized` = 这次加入让群落地。 */
export type MarketGroupJoinResponse = EndpointWire<typeof joinMarketGroupEndpoint>;

/** 批量市场群的单条（ADR-0284 §5「我的市场」）：不含消息；响应与身份无关。 */
export type MarketGroupSummary = Wire<typeof marketGroupSummarySchema>;

/** `GET /api/social/v1/market-groups?markets=a,b,…`：按请求顺序回。 */
export type MarketGroupsResponse = EndpointWire<typeof marketGroupsEndpoint>;

/**
 * 群目录 / 群搜索的一行（ADR-0284 §4 §5）：`messages24h` 是读侧已按「最后活跃超过 24 小时 = 0」老化后的数；
 * `joined` 只在带会话的搜索 / 目录响应里可信。
 */
export type GroupDiscoveryEntry = Wire<typeof groupDiscoveryEntrySchema>;

/** `GET /api/social/v1/groups/search?q=`：按 ADR-0284 §4 排序的已落地公开群。 */
export type GroupSearchResponse = EndpointWire<typeof searchGroupsEndpoint>;

/** `GET /api/social/v1/groups/directory`：三个服务端分区（「我的市场」由壳调批量市场群接口）。 */
export type GroupDirectoryResponse = EndpointWire<typeof groupDirectoryEndpoint>;

/** `POST …/groups/:groupId/leave`：幂等；`left = false` = 本来就不是成员。 */
export type GroupLeaveResponse = EndpointWire<typeof leaveGroupEndpoint>;

// ── HTTP：群视图 / 管理 ──

export type GroupChannelView = Wire<typeof groupChannelViewSchema>;

/** 群成员（SIGLA-2308）：管理面板任免用；访客看不到成员列表（ADR-0278 §3）。 */
export type GroupMemberView = Wire<typeof groupMemberViewSchema>;

/**
 * `GET …/groups/:groupId/members?q=&cursor=`（SIGLA-2329）：走 SOCIAL_DB 成员投影，每页 50，不唤醒群 DO。
 * `nextCursor` 原样回传取下一页；`staffCount` 只在浏览模式首页出现。
 */
export type GroupMemberPage = EndpointWire<typeof groupMembersEndpoint>;

/** 旧名保留给壳。 */
export type GroupMembersResponse = GroupMemberPage;

/** 被本群封禁的人（SIGLA-2329，admin 及以上可读）。 */
export type GroupBanView = Wire<typeof groupBanViewSchema>;

export type GroupBanListResponse = EndpointWire<typeof groupBansEndpoint>;

/** 新建 / 修改频道的输入（SIGLA-2308）。 */
export type GroupChannelCreateRequest = Omit<
  RequestWire<typeof createGroupChannelEndpoint>,
  "groupId"
>;

export type GroupChannelUpdateRequest = Omit<
  RequestWire<typeof updateGroupChannelEndpoint>,
  "groupId" | "channelId"
>;

/** `POST …/groups/:groupId/members/:userId/role`：`member` = 撤掉 moderator / admin。 */
export type GroupMemberRoleRequest = Omit<
  RequestWire<typeof setGroupMemberRoleEndpoint>,
  "groupId" | "userId"
>;

/** `GET …/groups/:groupId`：群资料 + 我的角色 + 我能看到的频道（可选字段的容忍默认值见契约注释）。 */
export type GroupView = Wire<typeof groupViewSchema>;

/** 防突袭现状（staff 视角）：到期时刻 + 自动开启那一刻的加入速率快照（手动开启 = null）。 */
export type GroupRaidView = Wire<typeof groupRaidViewSchema>;

/** 加入速率快照：最近 1 分钟 / 前 1 小时（不含最近 1 分钟）的加入人数。 */
export type GroupJoinRateSnapshot = Wire<typeof groupJoinRateSnapshotSchema>;

/** 一条处置通知（ADR-0282 §4）：本人只需要原因、期限与能不能申诉。 */
export type GroupNoticeView = Wire<typeof groupNoticeViewSchema>;

/** 群审核设置的可读快照（SIGLA-2303）：群白名单追加项、群屏蔽词、防突袭到期；写路径回同一形状。 */
export type GroupModerationSettingsView = Wire<typeof groupModerationSettingsViewSchema>;

/** 删消息 / 标待审 / 解除待审（SIGLA-2305）：moderator 及以上，且严格高于消息作者。 */
export type GroupModerationMessageRequest = Omit<
  RequestWire<typeof moderateGroupMessageEndpoint>,
  "groupId" | "channelId" | "seq"
>;

/** 禁言 / 解除禁言 / 移出 / 封禁 / 解封（SIGLA-2305 / SIGLA-2334）。 */
export type GroupModerationMemberRequest = Omit<
  RequestWire<typeof moderateGroupMemberEndpoint>,
  "groupId" | "userId"
>;

/** 慢速模式（SIGLA-2305）：moderator 及以上，档位照 ADR-0282 §2 R4。 */
export type GroupModerationSlowModeRequest = Omit<
  RequestWire<typeof setGroupSlowModeEndpoint>,
  "groupId" | "channelId"
>;

/** 删 / 待审结果的回包：变更后的那条（已归档抹除时 message 为 null）。 */
export type GroupModerationMessageResponse = EndpointWire<typeof moderateGroupMessageEndpoint>;

/** 成员处置回包：被处置者收到的通知（解封 / 自我处置为 null）。 */
export type GroupModerationMemberResponse = EndpointWire<typeof moderateGroupMemberEndpoint>;

/** 慢速模式回包：生效后的秒数。 */
export type GroupModerationSlowModeResponse = EndpointWire<typeof setGroupSlowModeEndpoint>;

// ── HTTP：举报 / 申诉 / 系统通知 ──

/** 举报一条群消息 / 群内用户 / 群（SIGLA-2306）：原因与私信同一套，含 impersonation。 */
export type GroupReportRequest = Omit<RequestWire<typeof reportGroupEndpoint>, "groupId">;

/** 举报回执：同一举报人对同一目标重复提交时 `duplicate` 为 true（服务端返回首次那条）。 */
export type GroupReportResponse = Wire<typeof reportReceiptSchema>;

/**
 * 本群举报队列的一条（staff 视角，SIGLA-2329）：**不含举报人身份**，只有同一目标下的匿名编号；
 * `opsOnly` = scam / impersonation / illegal：staff 处理后进 Handled，但仍在运营队列（`siglaReviewing`）。
 */
export type GroupReportView = Wire<typeof groupReportViewSchema>;

export type GroupReportHandledView = Wire<typeof groupReportHandledViewSchema>;

/** `GET …/groups/:groupId/reports`（moderator 及以上）。 */
export type GroupReportListResponse = EndpointWire<typeof groupReportsEndpoint>;

/** `POST …/groups/:groupId/reports/:reportId` 的回包（staff 视角，同样不含举报人身份）。 */
export type GroupReportResolveResponse = EndpointWire<typeof resolveGroupReportEndpoint>;

/** 我的申诉（SIGLA-2311）。`dispositionId` = 群处置通知的 `noticeId`。 */
export type GroupAppealListResponse = EndpointWire<typeof myAppealsEndpoint>;

/** 本群申诉队列的一条：申诉 + 原处置；`reconsider` = owner 复议自己的处置（旧服务端缺省 = false）。 */
export type GroupAppealReviewView = Wire<typeof groupAppealReviewViewSchema>;

export type GroupAppealReviewListResponse = EndpointWire<typeof groupAppealsEndpoint>;

/**
 * Sigla 系统通知通道的一条（SIGLA-2329）：`appeal_result` 的 `outcome` = accepted | rejected；
 * `report_result` 的 `outcome` = actioned | no_violation（不透露具体处置）。
 */
export type SocialSystemNotificationView = Wire<typeof socialSystemNotificationViewSchema>;

/** `GET /api/social/v1/notifications?cursor=`：新 → 旧，每页 50；`unreadCount` 只在首页给。 */
export type SocialSystemNotificationPage = EndpointWire<typeof socialSystemNotificationsEndpoint>;

/** 提交申诉：群通知（`groupId` + `noticeId`）或直接给处置 ID（`dispositionId`）二选一。 */
export type GroupAppealSubmitRequest = RequestWire<typeof submitAppealEndpoint>;

export type GroupAppealDecisionRequest = Omit<
  RequestWire<typeof decideGroupAppealEndpoint>,
  "groupId" | "appealId"
>;

export type GroupAppealDecisionResponse = EndpointWire<typeof decideGroupAppealEndpoint>;

// ── HTTP：分片票据 / 内容 ──

/**
 * `POST …/groups/:groupId/connect`：60 秒票据，连 `GET …/groups/:groupId/socket`（子协议 `sigla.group-ticket`）。
 * `mode = "poll"` = 访客降级（ADR-0279 §7）：不连 WS，客户端每 5 秒拉最新一页快照；成员永远 `live`。
 */
export type GroupConnectResponse = EndpointWire<typeof connectGroupEndpoint>;
export type GroupConnectMode = GroupConnectResponse["mode"];

/** 访客降级后拉快照的节拍（ADR-0279 §7：每 5 秒一次）。 */
export const GROUP_VISITOR_POLL_INTERVAL_MS = 5_000;

/** 一条消息上的表情（SIGLA-2292）：同一 emoji 聚合出所有加过它的人；访客只看计数、不能点。 */
export type GroupReactionView = Wire<typeof groupReactionViewSchema>;

/** 引用回复引到的那一条（SIGLA-2292）：快照；原消息删后 `deleted = true`（壳显示「原消息已删除」）。 */
export type GroupReplyRef = Wire<typeof groupReplyRefSchema>;

/**
 * 结构化提及（SIGLA-2293，PRD §D）：正文里 `@…` 的区间（UTF-16 下标，左闭右开）与目标。`user` = 提及一个成员；
 * `all` = `@全体`，只有 admin 及以上能发，不按人计数、不推送、只高亮（ADR-0281 §6）。
 */
export type GroupMentionEntity = Wire<typeof groupMentionEntitySchema>;

/**
 * 币种标签（SIG-251）：正文里 `$BTC` / `$PURR/USDC` 的区间（UTF-16 下标，左闭右开）与符号。
 * 服务端只校验语法，符号是否对应活市场由壳按当前网络判（不存在 → 普通文字不可点）。
 */
export type GroupCashtagEntity = Wire<typeof groupCashtagEntitySchema>;

/**
 * 一条消息上的一张图（SIGLA-2294）。**不含对象 key**。`url` = 1–2 小时有效的签名读路径（公开群全体成员频道）；
 * 其余 = null，客户端走带会话的 `GET …/groups/:groupId/media/:messageId/:position`。
 */
export type GroupAttachmentView = Wire<typeof groupAttachmentViewSchema>;

/** `POST …/groups/:groupId/channels/:channelId/media`（body = 图片字节）：一次性上传票据，10 分钟内随消息发送。 */
export type GroupMediaUploadResponse = Wire<typeof groupMediaUploadResponseSchema>;

/**
 * 发言者视图（PRD §C，SIGLA-2295）：只回「开启公开交易表现」的人的地址（显示时现读的派生，ADR-0278 §12）；
 * `role` 读 SOCIAL_DB 成员投影；`operator` = 运营账号（壳画「Sigla Team」徽章）。
 */
export type GroupSpeakerResponse = EndpointWire<typeof groupSpeakersEndpoint>;
export type GroupSpeakerView = GroupSpeakerResponse["speakers"][number];

/** 一次发言者视图最多查多少人（客户端只问屏上可见的发言者，这个上限是请求形状闸）。 */
export const GROUP_SPEAKER_LOOKUP_LIMIT = 50;

/** 服务端从正文抽出的外链（ADR-0282 §2 R7，SIGLA-2303）：客户端只把区间渲染成可点。 */
export type GroupLinkEntity = Wire<typeof groupLinkEntitySchema>;

/**
 * 一条群消息（群 DO `group_messages` 行的投影）。`id` = 客户端 `clientMessageId`（ULID 幂等键）；`seq` 按频道递增。
 * `kind = system` 的发送者恒为 {@link GROUP_SYSTEM_SENDER_ID}；`moderation = held` 对他人折叠、作者仍见原文。
 */
export type GroupMessageView = Wire<typeof groupMessageViewSchema>;

/** 系统消息的种类（SIGLA-2298；`raid` = 防突袭自动开启的 staff 频道提示，SIGLA-2303）。 */
export type GroupSystemMessageKind = NonNullable<GroupMessageView["systemKind"]>;

/** 系统消息的发送者 ID：不是任何用户（用户 ID 是 ULID 形状，不会撞）。 */
export const GROUP_SYSTEM_SENDER_ID = "system";

/** 置顶的一条（SIGLA-2292）：消息快照，原消息删 / 归档后照常显示。 */
export type GroupPinView = Wire<typeof groupPinViewSchema>;

/** `GET …/channels/:channelId/pins`：每频道至多 `GROUP_PIN_LIMIT` 条，按置顶时刻倒序。 */
export type GroupPinListResponse = EndpointWire<typeof groupPinsEndpoint>;

/** `GET …/channels/:channelId/messages?before=<seq>&limit=`：`before` 之前（不含）的至多 `limit` 条，按 seq 正序。 */
export type GroupMessagePage = EndpointWire<typeof groupHistoryEndpoint>;

export const GROUP_HISTORY_PAGE_SIZE = 50;

/** 每频道置顶上限（PRD §D）。 */
export const GROUP_PIN_LIMIT = 50;

/** 一条消息上至多多少种表情（PRD §D）。每人对每种表情只算一次。 */
export const GROUP_REACTION_KIND_LIMIT = 20;

/** 引用回复摘要快照的字数（PRD §D：与预览同为 120 字）。 */
export const GROUP_REPLY_PREVIEW_LENGTH = 120;

/** 编辑时限：发出后 15 分钟（与私信 `DM_MESSAGE_ACTION_WINDOW_MS` 同口径）。 */
export const GROUP_MESSAGE_EDIT_WINDOW_MS = 15 * 60_000;

/** 编辑 / 撤回 / 表情 / 置顶在「发出后多久之内」还能做（`createdAt` 非法 → 按超时）。 */
export function groupEditWindowOpen(createdAt: string, nowMs: number): boolean {
  const createdMs = Date.parse(createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs <= GROUP_MESSAGE_EDIT_WINDOW_MS;
}

/** HTTP 拒绝码。私密群对非成员与「群不存在」同一个回答（`GROUP_NOT_FOUND`），不泄露存在性。 */
export type GroupHttpError = (typeof GROUP_HTTP_ERRORS)[number];

// ── 分片 WS（服务端 → 客户端）──

/** 连上那一帧：身份、各频道最新序号与在线数（成员 + 访客，5 秒前的汇总），不带任何消息。 */
export type GroupHelloFrame = Wire<typeof groupHelloFrameSchema>;

export type GroupChannelHead = Wire<typeof groupChannelHeadSchema>;

/**
 * 一个合批窗口（≤ 100 ms）里本连接能读到的新消息，已落库。`messages` 只含正在看的频道；`heads` 给本批涉及的每个可读频道
 * 的最新序号，客户端据此标未读、发现缺口。
 */
export type GroupBatchFrame = Wire<typeof groupBatchFrameSchema>;

/** 在线数（5 秒节拍，变了才发）。 */
export type GroupOnlineFrame = Wire<typeof groupOnlineFrameSchema>;

/** 编辑 / 撤回 / 表情变化（SIGLA-2292）：按频道推给正在看的连接，客户端按 `seq` 覆盖本地那条。 */
export type GroupMessageChangeFrame = Wire<typeof groupMessageChangeFrameSchema>;

/** 置顶列表变化（SIGLA-2292）：只推给正在看这个频道的连接，每次给完整列表。 */
export type GroupPinsFrame = Wire<typeof groupPinsFrameSchema>;

/** 处置撤权帧（SIGLA-2305）：分片按 userId 关闭在线连接前先发；客户端停止自动重连并刷新到只读 / 封禁态。 */
export type GroupRevokedFrame = Wire<typeof groupRevokedFrameSchema>;

/** 处置通知帧（SIGLA-2305）：AutoMod 禁言 / 被删消息 / 被标待审，只发给本人。 */
export type GroupNoticeFrame = Wire<typeof groupNoticeFrameSchema>;

/** 群资料 / 频道表 / 成员角色变了（SIGLA-2308）：客户端据此按自己的身份重拉群视图。 */
export type GroupProfileFrame = Wire<typeof groupProfileFrameSchema>;

export type GroupServerFrame =
  | GroupHelloFrame
  | GroupBatchFrame
  | GroupOnlineFrame
  | GroupMessageChangeFrame
  | GroupPinsFrame
  | GroupRevokedFrame
  | GroupNoticeFrame
  | GroupProfileFrame;

// ── 分片 WS RPC（客户端 → 分片 → 群 DO）──

export const GROUP_RPC_METHODS = GROUP_RPC_METHOD_VALUES;
export type GroupRpcMethod = (typeof GROUP_RPC_METHODS)[number];

/** `send`：`clientMessageId` 是 ULID 幂等键；有图时正文可为空串；卡片与正文 / 图片互斥。 */
export type GroupSendParams = Wire<(typeof groupRpcParams)["send"]>;
/** 切换正在看的频道：之后只对它收全文，其它频道只收 head。重连后须重发。 */
export type GroupWatchParams = Wire<(typeof groupRpcParams)["watch"]>;
/** 编辑自己的文字消息（服务端判定 15 分钟时限）。 */
export type GroupEditParams = Wire<(typeof groupRpcParams)["edit"]>;
/** 撤回自己的消息（留墓碑）。 */
export type GroupUnsendParams = Wire<(typeof groupRpcParams)["unsend"]>;
/** 加 / 取消一条表情。 */
export type GroupReactParams = Wire<(typeof groupRpcParams)["react"]>;
/** 置顶 / 取消置顶（moderator 及以上）。 */
export type GroupPinMessageParams = Wire<(typeof groupRpcParams)["pin"]>;

/** 客户端 → 分片的 RPC 帧（契约按方法定了入参形状）。 */
export type GroupRpcRequest = Wire<typeof groupClientFrameSchema>;

export const GROUP_RPC_ERRORS = GROUP_RPC_ERROR_VALUES;
export type GroupRpcError = (typeof GROUP_RPC_ERRORS)[number];

/**
 * RPC 结果帧：`send` / `edit` / `unsend` / `react` 回落库的那条；`watch` 回正在看的频道；`pin` / `unpin` 回本频道最新的
 * 置顶列表。LIMIT 类拒绝（RATE_LIMITED / SLOW_MODE / DUPLICATE / JOIN_COOLDOWN / TIMED_OUT）带 `retryAfterSeconds`。
 */
export type GroupRpcResult = Wire<typeof groupRpcResultFrameSchema>;
