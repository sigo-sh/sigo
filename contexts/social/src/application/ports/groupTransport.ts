// 群聊客户端端口（ADR-0279 §3 §7，SIGLA-2289）：HTTP（建群 / 加入 / 退出 / 群资料 / 领票 / 补拉）与分片 WS。
// 线上实现在 `infrastructure/client/groupClient`，测试用假实现；连接器只依赖这两个端口。
import type { GroupRole, GroupVisibility } from "../../domain/social.types";
import type { GroupHeadsResponse } from "../../domain/value-objects/groupInboxProtocol";
import type {
  GroupAppealDecisionRequest,
  GroupAppealDecisionResponse,
  GroupAppealListResponse,
  GroupAppealReviewListResponse,
  GroupAppealSubmitRequest,
  GroupBanListResponse,
  GroupChannelCreateRequest,
  GroupChannelUpdateRequest,
  GroupChannelView,
  GroupConnectResponse,
  GroupCreateInput,
  GroupCreateResponse,
  GroupDirectoryResponse,
  GroupInvitationPrecheck,
  GroupInvitationView,
  GroupInviteJoinResponse,
  GroupInviteLinkCreateInput,
  GroupInviteLinkView,
  GroupInvitePreview,
  GroupJoinRequestView,
  GroupJoinResponse,
  GroupLeaveResponse,
  GroupMediaUploadResponse,
  GroupMemberRoleRequest,
  GroupMembersResponse,
  GroupMessagePage,
  GroupModerationMemberRequest,
  GroupModerationMemberResponse,
  GroupModerationMessageRequest,
  GroupModerationMessageResponse,
  GroupModerationSettingsView,
  GroupModerationSlowModeRequest,
  GroupModerationSlowModeResponse,
  GroupPinListResponse,
  GroupReportListResponse,
  GroupReportRequest,
  GroupReportResolveResponse,
  GroupReportResponse,
  GroupRpcError,
  GroupRpcResult,
  GroupSearchResponse,
  GroupServerFrame,
  GroupSpeakerResponse,
  GroupView,
  MarketGroupJoinResponse,
  MarketGroupResponse,
  MarketGroupsResponse,
  SocialSystemNotificationPage,
} from "../../domain/value-objects/groupProtocol";
import type { DmImageUploadInput, DmMediaSource } from "./dmTransport";

/** HTTP 拒绝：`code` = 服务端错误体（`GROUP_NOT_FOUND` / `USERNAME_REQUIRED` …）。 */
export class GroupHttpFailure extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.name = "GroupHttpFailure";
    this.status = status;
    this.code = code;
  }
}

/** 分片 RPC 被拒（服务端判定，不可重试）。`retryAfterSeconds` = 限速类拒绝的剩余秒数。 */
export class GroupRpcFailure extends Error {
  readonly code: GroupRpcError;
  readonly retryAfterSeconds: number | null;

  constructor(code: GroupRpcError, retryAfterSeconds: number | null = null) {
    super(code);
    this.name = "GroupRpcFailure";
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface GroupHttpPort {
  create(name: string, options?: GroupCreateInput): Promise<GroupCreateResponse>;
  view(groupId: string): Promise<GroupView>;
  join(groupId: string): Promise<GroupJoinResponse>;
  leave(groupId: string): Promise<GroupLeaveResponse>;
  connect(groupId: string): Promise<GroupConnectResponse>;
  /** 已加入的群头（ADR-0281 §5）：服务端按本人收件箱里的成员关系逐群读，客户端不传群列表。 */
  heads(): Promise<GroupHeadsResponse>;
  history(
    groupId: string,
    channelId: string,
    before: number | null,
    limit: number,
  ): Promise<GroupMessagePage>;
  /** 某频道的置顶列表（归档群照常可读）。 */
  pins(groupId: string, channelId: string): Promise<GroupPinListResponse>;
  /** 发言者视图（SIGLA-2295）：只对这些 userId 现读地址（未开启公开交易表现的人没有地址）。 */
  speakers(groupId: string, userIds: readonly string[]): Promise<GroupSpeakerResponse>;
  /** 市场的自动群（SIGLA-2298）：`market` = `perp:<coin>` / `spot:<tokenId>` / `outcome:<id>`。 */
  marketGroup(market: string): Promise<MarketGroupResponse>;
  /** 批量市场群（SIGLA-2301，ADR-0284 §5）：一次 ≤ 20 个，不含消息。 */
  marketGroups(markets: readonly string[]): Promise<MarketGroupsResponse>;
  /** 群搜索（SIGLA-2301，ADR-0284 §4）：`q` ≥ 2 字符。 */
  searchGroups(query: string): Promise<GroupSearchResponse>;
  /** 群目录（SIGLA-2301，ADR-0284 §5）：官方 / 热门市场 / 社区（「我的市场」走批量市场群）。 */
  groupDirectory(): Promise<GroupDirectoryResponse>;
  /** 加入市场的自动群：虚群首次加入即落地。 */
  joinMarketGroup(market: string): Promise<MarketGroupJoinResponse>;
  /** 删消息 / 标待审 / 解除（SIGLA-2305）：moderator 及以上，服务端判「高一级才能处置低一级」。 */
  moderateMessage(
    groupId: string,
    channelId: string,
    seq: number,
    input: GroupModerationMessageRequest,
  ): Promise<GroupModerationMessageResponse>;
  /** 禁言 / 移出 / 封禁 / 解封（SIGLA-2305）。 */
  moderateMember(
    groupId: string,
    userId: string,
    input: GroupModerationMemberRequest,
  ): Promise<GroupModerationMemberResponse>;
  /** 开 / 关频道慢速模式（SIGLA-2305）。 */
  setSlowMode(
    groupId: string,
    channelId: string,
    input: GroupModerationSlowModeRequest,
  ): Promise<GroupModerationSlowModeResponse>;
  /** 举报一条群消息（SIGLA-2306）：服务端冻结证据，重复提交幂等。 */
  reportMessage(
    groupId: string,
    channelId: string,
    seq: number,
    input: GroupReportRequest,
  ): Promise<GroupReportResponse>;
  /** 举报群内一个用户（带群上下文，自建群 staff 可见）。 */
  reportUser(
    groupId: string,
    userId: string,
    input: GroupReportRequest,
  ): Promise<GroupReportResponse>;
  /** 举报一个群（只到运营队列）。 */
  reportGroup(groupId: string, input: GroupReportRequest): Promise<GroupReportResponse>;
  /**
   * 本群举报队列（moderator 及以上）：`open` = 待处理；`handled` = 近 30 天处理过的（含 staff 处理过、
   * 运营仍在复核的优先类举报，SIGLA-2329）。
   */
  reports(
    groupId: string,
    status: "open" | "handled" | "resolved" | "dismissed",
    limit: number,
  ): Promise<GroupReportListResponse>;
  /** 处置本群举报（优先类原因：进 Handled 但不关单，运营继续复核，SIGLA-2329）。 */
  resolveReport(
    groupId: string,
    reportId: string,
    status: "resolved" | "dismissed",
  ): Promise<GroupReportResolveResponse>;
  /** Sigla 系统通知通道（申诉结果 / 举报结果，SIGLA-2329）：新 → 旧，`cursor` = 上一页的 `nextCursor`。 */
  systemNotifications(cursor: string | null): Promise<SocialSystemNotificationPage>;
  /** 标系统通知已读；空数组 = 全部。 */
  markSystemNotificationsRead(notificationIds: readonly string[]): Promise<void>;
  /** 我的申诉（用户侧，按提交时间倒序）。 */
  appeals(limit: number): Promise<GroupAppealListResponse>;
  /** 提交申诉：`noticeId` 必须出现在本人群通知里。 */
  submitAppeal(
    input: GroupAppealSubmitRequest,
  ): Promise<{ readonly appeal: GroupAppealListResponse["appeals"][number] }>;
  /** 本群申诉队列（自建群 admin 及以上）。 */
  groupAppeals(
    groupId: string,
    status: "open" | "accepted" | "rejected",
    limit: number,
  ): Promise<GroupAppealReviewListResponse>;
  /** 复核本群 staff 处置的申诉。 */
  decideGroupAppeal(
    groupId: string,
    appealId: string,
    input: GroupAppealDecisionRequest,
  ): Promise<GroupAppealDecisionResponse>;
  /** 邀请链接（SIGLA-2307）：admin 及以上创建 / 撤销 / 列表。 */
  createInviteLink(
    groupId: string,
    input: GroupInviteLinkCreateInput,
  ): Promise<GroupInviteLinkView>;
  inviteLinks(groupId: string): Promise<readonly GroupInviteLinkView[]>;
  revokeInviteLink(groupId: string, token: string): Promise<GroupInviteLinkView>;
  /** 邀请链接落地页预览（非成员也能读群名与是否要审批）。 */
  invitePreview(token: string): Promise<GroupInvitePreview>;
  /** 经邀请链接进群：直接入群或生成入群申请。 */
  joinByInvite(token: string): Promise<GroupInviteJoinResponse>;
  /** 入群申请（moderator 及以上）：列表与审批 / 拒绝。 */
  joinRequests(groupId: string): Promise<readonly GroupJoinRequestView[]>;
  decideJoinRequest(
    groupId: string,
    requestId: string,
    action: "approve" | "reject",
  ): Promise<{ readonly joined: boolean }>;
  /** 成员邀请指定用户（受对方群邀请策略约束）。 */
  inviteMember(groupId: string, userId: string): Promise<GroupInvitationView>;
  /** 邀请指定用户前的预检（SIGLA-2329，只读）。 */
  invitationPrecheck(groupId: string, userId: string): Promise<GroupInvitationPrecheck>;
  /** 接受 / 拒绝发给我的群邀请（Requests 分区）。 */
  respondInvitation(
    groupId: string,
    invitationId: string,
    accept: boolean,
  ): Promise<{ readonly joined: boolean }>;
  /** 私密群「需要审批」开关（admin 及以上）。 */
  setApprovalRequired(groupId: string, approvalRequired: boolean): Promise<GroupView>;
  /**
   * 群资料（SIGLA-2329，admin 及以上、自建群）：简介（空串 / null = 清空）与公开 ↔ 私密切换。
   * 私密转公开时服务端自动批准待审申请、作废全部邀请链接。回最新群视图。
   */
  updateGroupProfile(groupId: string, patch: GroupProfilePatch): Promise<GroupView>;
  /** 清掉群图标（回默认图标）。 */
  removeGroupIcon(groupId: string): Promise<{ readonly iconUrl: null }>;
  /** 群审核设置（SIGLA-2303 / 2308 管理面板）：白名单追加项、屏蔽词、防突袭到期。 */
  moderationSettings(groupId: string): Promise<GroupModerationSettingsView>;
  setRaidMode(
    groupId: string,
    input: { readonly active: boolean; readonly durationSeconds?: number },
  ): Promise<GroupModerationSettingsView>;
  appendLinkHost(groupId: string, host: string): Promise<GroupModerationSettingsView>;
  replaceBlockedTerms(
    groupId: string,
    terms: readonly string[],
  ): Promise<GroupModerationSettingsView>;
  /**
   * 群成员列表（成员可读，SIGLA-2308；SIGLA-2329 起走 SOCIAL_DB 投影，每页 50）：
   * 不带 `query` = 浏览，带 = 用户名前缀搜索；`cursor` = 上一页的 `nextCursor`。
   */
  members(
    groupId: string,
    input?: { readonly query?: string; readonly cursor?: string },
  ): Promise<GroupMembersResponse>;
  /** 被本群封禁的人（admin 及以上，SIGLA-2329）。 */
  bans(groupId: string): Promise<GroupBanListResponse>;
  /** 移除一条群白名单域名（admin 及以上，SIGLA-2329）。 */
  removeLinkHost(groupId: string, host: string): Promise<GroupModerationSettingsView>;
  /** 新建 / 修改 / 删除频道（admin 及以上，SIGLA-2308）。 */
  createChannel(groupId: string, input: GroupChannelCreateRequest): Promise<GroupChannelView>;
  updateChannel(
    groupId: string,
    channelId: string,
    input: GroupChannelUpdateRequest,
  ): Promise<GroupChannelView>;
  deleteChannel(groupId: string, channelId: string): Promise<{ readonly channelId: string }>;
  /** 改群名（admin 及以上）。 */
  renameGroup(groupId: string, name: string): Promise<GroupView>;
  /** 任免 moderator / admin、转让、解散（SIGLA-2308）。 */
  setMemberRole(
    groupId: string,
    userId: string,
    input: GroupMemberRoleRequest,
  ): Promise<{ readonly role: GroupRole }>;
  transferOwner(
    groupId: string,
    userId: string,
  ): Promise<{ readonly ownerId: string; readonly myRole: string }>;
  dissolveGroup(groupId: string): Promise<GroupView>;
}

/** 一条已建立（或正在建立）的分片连接。`send` 只在打开时可用，否则返回 false。 */
export interface GroupSocket {
  send(data: string): boolean;
  close(): void;
}

/** 分片 WS 推来的一帧（客户端已按契约的帧 schema 解析；不认识 / 不合契约的帧在传输层丢掉）。 */
export type GroupSocketFrame = GroupServerFrame | GroupRpcResult;

export interface GroupSocketHandlers {
  readonly onOpen: () => void;
  readonly onFrame: (frame: GroupSocketFrame) => void;
  /** 连接断开（含握手失败）；`code` = WS 关闭码（拿不到时 1006）。 */
  readonly onClose: (code: number) => void;
}

export interface GroupSocketPort {
  open(groupId: string, ticket: string, handlers: GroupSocketHandlers): GroupSocket;
}

/**
 * 群图片（SIGLA-2294）：上传走会话 Bearer 拿一次性票据；读图优先用服务端签出的公开 URL（免会话、公开缓存），
 * 没有签名（私密群 / staff 频道）或签名失效时走带会话的读路径（群 DO 校验读者）。
 */
/** `PATCH …/groups/:groupId` 的群资料字段（SIGLA-2329）。 */
export interface GroupProfilePatch {
  readonly description?: string | null;
  readonly visibility?: GroupVisibility;
  readonly approvalRequired?: boolean;
}

export interface GroupMediaPort {
  /** 上传群图标（SIGLA-2329，admin 及以上、自建群；方图由壳裁好）。回新图标读路径。 */
  uploadIcon(groupId: string, input: DmImageUploadInput): Promise<{ readonly iconUrl: string }>;
  upload(
    groupId: string,
    channelId: string,
    input: DmImageUploadInput,
  ): Promise<GroupMediaUploadResponse>;
  source(input: {
    readonly groupId: string;
    readonly messageId: string;
    readonly position: number;
    readonly variant: "full" | "thumb";
    /** 视图里的签名读路径（相对 API origin）；null = 只能会话读。 */
    readonly signedUrl: string | null;
  }): Promise<DmMediaSource>;
}

export interface SocialGroupClient {
  readonly http: GroupHttpPort;
  readonly socket: GroupSocketPort;
  readonly media: GroupMediaPort;
}
