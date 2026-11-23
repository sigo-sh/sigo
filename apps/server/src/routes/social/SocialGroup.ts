import { DurableObject } from "cloudflare:workers";

import { drainOutbox, nextOutboxDueAt, runAlarm, type SinkRegistry } from "@sigla/durable-work";
import {
  ackGroupMediaDelete,
  advanceAutoGroupLifecycle,
  appendGroupLinkHostForGroup,
  applyGroupProjection,
  applyGroupSocialSuspension,
  beginGroupArchiveSegment,
  canSetGroupIcon,
  commitGroupArchiveRewrite,
  commitGroupArchiveSegment,
  commitGroupMessageReport,
  completeGroupMediaUpload,
  configureGroupPlatform,
  createGroupBatcher,
  createGroupChannel,
  createGroupFanoutRoster,
  createGroupInviteLink,
  createGroupMediaUpload,
  createOfficialGroup,
  createUserGroup,
  decideGroupJoinRequest,
  decodeGroupArchiveSegment,
  deleteGroupChannel,
  discardGroupMediaUpload,
  dissolveGroup,
  dueGroupMediaDeletes,
  editGroupMessage,
  encodeGroupArchiveSegment,
  eraseGroupMessage,
  eraseGroupUser,
  failGroupMediaDelete,
  findGroupMessage,
  flushDueGroupDigests,
  GROUP_ARCHIVE_WORK_PER_ALARM,
  GROUP_DIGEST_TOPIC,
  GROUP_FANOUT_BATCH_MS,
  GROUP_FANOUT_REPORT_INTERVAL_MS,
  GROUP_MENTION_TOPIC,
  GROUP_PROJECTION_TOPIC,
  GROUP_SCHEMA_MIGRATIONS,
  groupArchivedSegmentKeyOf,
  groupArchiveErasuresOf,
  groupChannelAccess,
  groupEvidenceKeyOf,
  groupHeadsFor,
  groupHeadSnapshot,
  groupHistoryFor,
  groupInvitationPrecheck,
  groupInviteLinksOf,
  groupInvitePreview,
  groupIsBanned,
  groupJoinRequestsOf,
  groupMediaObjectFor,
  groupMediaRefOf,
  groupMediaSigningTargets,
  groupMediaUrlExpiry,
  groupMemberRole,
  groupModerationActorOf,
  groupModerationSettingsView,
  groupPinsFor,
  groupPreviewSnapshot,
  groupPurgeReady,
  groupReaderOf,
  groupReportAttachmentsOf,
  groupViewFor,
  groupVisitorPollRequired,
  inviteGroupMember,
  joinGroupMember,
  joinGroupViaInvite,
  leaveGroupMember,
  listGroupBans,
  materializeAutoGroup,
  migrateChannelSchema,
  moderateGroupMember,
  moderateGroupMessage,
  nextGroupArchiveAt,
  nextGroupArchiveRewrite,
  nextGroupDigestAt,
  nextGroupMediaWorkAt,
  perEnvelopeSink,
  planGroupMessageReport,
  postGroupMessage,
  queryGroupGovernanceAudit,
  reactToGroupMessage,
  readGroupAutoConfig,
  readGroupConfigAudit,
  readGroupGovernanceAudit,
  readGroupMemberNotices,
  readGroupOpsDetail,
  readGroupTombstoneSnapshot,
  recordGroupDigestMessage,
  redactGroupArchivedMessages,
  refreshGroupMemberSnapshot,
  removeGroupLinkHostForGroup,
  renameGroup,
  replaceGroupBlockedTermsForGroup,
  requestAutoGroupPurge,
  respondGroupInvitation,
  reverseGroupDisposition,
  revokeGroupInviteLink,
  setGroupAllSubscription,
  setGroupApprovalRequired,
  setGroupBanned,
  setGroupDescription,
  setGroupIcon,
  setGroupMemberRole,
  setGroupModerator,
  setGroupOpsFlags,
  setGroupPin,
  setGroupRaidMode,
  setGroupRedirect,
  setGroupSlowMode,
  setGroupTemplateOverride,
  setGroupVisibility,
  setOfficialGroupIcon,
  signGroupMediaUrl,
  SOCIAL_PROJECTION_MAX_ATTEMPTS,
  sweepExpiredGroupUploads,
  transferGroupOwnership,
  unsendArchivedGroupMessage,
  unsendGroupMessage,
  updateGroupChannel,
  withoutMessageSnapshot,
  type ChannelAudience,
  type ChannelPostPolicy,
  type CreateUserGroupInput,
  type DispositionKind,
  type DmCardInput,
  type DmImageMime,
  type GroupAdmitDecision,
  type GroupArchivedMessage,
  type GroupAuthorityView,
  type GroupBanView,
  type GroupChannelAccess,
  type GroupChannelHead,
  type GroupChannelView,
  type GroupDigestDelivery,
  type GroupDigestPayload,
  type GroupErasureOutcome,
  type GroupFanoutRoster,
  type GroupGovernanceAuditQuery,
  type GroupHeadSnapshot,
  type GroupHistoryResult,
  type GroupInboxInvitation,
  type GroupInboxMembershipProjection,
  type GroupInvitationPrecheckReason,
  type GroupInvitationView,
  type GroupInviteJoinResponse,
  type GroupInviteLinkView,
  type GroupInvitePreview,
  type GroupJoinRequestView,
  type GroupMediaUploadOutcome,
  type GroupMemberSnapshotInput,
  type GroupMentionDelivery,
  type GroupMentionPayload,
  type GroupMessageView,
  type GroupModerationActor,
  type GroupModerationReason,
  type GroupModerationSettingsView,
  type GroupModerationWriteResult,
  type GroupNoticeView,
  type GroupOpsAuditView,
  type GroupOpsFlagPatch,
  type GroupOpsOutcome,
  type GroupOpsState,
  type GroupOutcome,
  type GroupPinView,
  type GroupPreview,
  type GroupProjection,
  type GroupReportError,
  type GroupRole,
  type GroupRpcError,
  type GroupShardConnections,
  type GroupVisibility,
  type GroupVisibilityChange,
  type MaterializeAutoGroupInput,
  type PostGroupMessageStats,
  type ReportEvidenceAttachment,
  type ReportMessageEvidence,
  type ReportReason,
} from "@sigla/social/server";

import type { Env } from "../../bindings";
import {
  recordGroupFanout,
  recordGroupSendRule,
  type GroupFanoutStats,
} from "../../platform/socialMetrics";
import type { GroupFanoutBatch } from "./SocialGroupFanout";
import { groupFanoutName } from "./socialSocket";

/** 分片转来的一条客户端写（参数未校验，群 DO 现场判定）。 */
export type GroupSubmission =
  | {
      readonly method: "send";
      readonly senderId: string;
      readonly clientMessageId: unknown;
      readonly channelId: unknown;
      readonly body: unknown;
      readonly replyToSeq?: unknown;
      readonly mentions?: unknown;
      readonly cashtags?: unknown;
      readonly attachments?: unknown;
      readonly card?: unknown;
      /** 运营人员的目录 ID（ADR-0283 §6，SIGLA-2312）：扇出分片现查后传入。 */
      readonly operatorId?: string;
    }
  | {
      readonly method: "edit";
      readonly senderId: string;
      readonly channelId: unknown;
      readonly seq: unknown;
      readonly body: unknown;
      readonly mentions?: unknown;
      readonly cashtags?: unknown;
      readonly operatorId?: string;
    }
  | {
      readonly method: "unsend";
      readonly senderId: string;
      readonly channelId: unknown;
      readonly seq: unknown;
    }
  | {
      readonly method: "react";
      readonly senderId: string;
      readonly channelId: unknown;
      readonly seq: unknown;
      readonly emoji: unknown;
      readonly active: unknown;
    }
  | {
      readonly method: "pin";
      readonly senderId: string;
      readonly channelId: unknown;
      readonly seq: unknown;
    }
  | {
      readonly method: "unpin";
      readonly senderId: string;
      readonly channelId: unknown;
      readonly seq: unknown;
    };

/** 一条写的处理结果（与 `GroupSubmission` 一一对应）。 */
export type GroupSubmissionResult =
  | {
      readonly ok: true;
      readonly kind: "message";
      readonly message: GroupMessageView;
      readonly audience: ChannelAudience;
    }
  | {
      readonly ok: true;
      readonly kind: "pins";
      readonly pins: readonly GroupPinView[];
      readonly audience: ChannelAudience;
    }
  | {
      readonly ok: false;
      readonly error: GroupRpcError;
      /** 限速类拒绝的剩余秒数（RATE_LIMITED / SLOW_MODE / DUPLICATE / JOIN_COOLDOWN / TIMED_OUT）。 */
      readonly retryAfterSeconds?: number;
    };

/** 进扇出合批的一条：新消息 / 被改写的一条 / 置顶列表变化，都带所在频道的受众（分片按它过滤连接）。 */
type FanoutItem =
  | {
      readonly kind: "message";
      readonly message: GroupMessageView;
      readonly audience: ChannelAudience;
    }
  | {
      readonly kind: "change";
      readonly message: GroupMessageView;
      readonly audience: ChannelAudience;
    }
  | {
      readonly kind: "pins";
      readonly channelId: string;
      readonly pins: readonly GroupPinView[];
      readonly audience: ChannelAudience;
    }
  | {
      /** 处置撤权（封禁 / 移出 / 社交撤权）：分片按 userId 发撤权帧并关闭连接。 */
      readonly kind: "revoke";
      readonly userId: string;
      readonly reason: "banned" | "kicked" | "suspended";
    }
  | {
      /** 处置通知实时推给本人（AutoMod 禁言 / 被删消息）：只发给 userId 匹配的连接。 */
      readonly kind: "notice";
      readonly userId: string;
      readonly notice: GroupNoticeView;
    }
  | {
      /** 群资料 / 频道表 / 角色变了：广播一帧，客户端重拉群视图（SIGLA-2308）。 */
      readonly kind: "profile";
    }
  | {
      /** 公开群转私密（SIGLA-2329）：访客连接（非成员）收撤权帧并断开，成员连接不受影响。 */
      readonly kind: "revokeVisitors";
    };

const EMPTY_FANOUT_STATS: GroupFanoutStats = { rpcs: 0, batches: 0, messages: 0, failedRpcs: 0 };

/** 签名 URL 的内存缓存上限（同一小时窗口内同一张图只签一次；超了整表清掉重来）。 */
const SIGNED_URL_CACHE_LIMIT = 5_000;

/** 归档写 R2 失败后的重试间隔（写失败的段留在 sealing，到点重来）。 */
const ARCHIVE_RETRY_MS = 60_000;

/** 一次闹钟至多投递多少份投影（保留期满删除要逐成员投递；按批摊开，剩余的行立即续挂）。 */
const GROUP_PROJECTION_WORK_PER_ALARM = 200;
/** alarm 的兜底间隔：先排到这么久之后再干活；某一段整体抛错就按它重来（行级失败走各自的退避）。 */
const GROUP_ALARM_FALLBACK_MS = 60_000;

/** 写一份投影到 SOCIAL_DB（测试经 `runInDurableObject` 替换以注入故障）。 */
export type GroupProjectionWriter = (projection: GroupProjection) => Promise<void>;

/**
 * 群 DO（ADR-0279 §1）：DO 名 = 群 ID。群的全部写入权威——群资料、成员行、频道目录、本群所有频道的消息定序与落库。
 * 不持 WebSocket：连接都在扇出分片 `SocialGroupFanout`。每条消息先落库，再推给有连接的分片（先落库再广播）。
 * 扇出（ADR-0279 §2，SIGLA-2291）：分片每 5 秒报连接数，内存名册据此算 K、给新连接分片、只广播给有连接的分片；
 * 推给分片按 100 ms 合批（静默后首条立即发，同一时刻至多一批在飞，保序）。
 * 投影（群目录 / 成员关系）与变更同一 `transactionSync` 写进 outbox，alarm 投递 SOCIAL_DB（ADR-0279 §5）。
 *
 * 迁移在构造函数里同步跑完（同 SocialDirectConversation）。
 */
export class SocialGroup extends DurableObject<Env> {
  protected writeProjection: GroupProjectionWriter = async (projection) => {
    if (!this.env.SOCIAL_DB) throw new Error("SOCIAL_DB binding missing");
    await applyGroupProjection(this.env.SOCIAL_DB.withSession("first-primary"), projection);
  };

  /** 成员关系投影的本人收件箱副本（ADR-0281 §3）。测试经 `runInDurableObject` 替换以注入故障。 */
  protected writeInboxProjection = async (projection: GroupInboxMembershipProjection) => {
    const inbox = this.env.SOCIAL_INBOX;
    if (!inbox) throw new Error("SOCIAL_INBOX binding missing");
    await inbox.getByName(projection.userId).applyGroupMembership({
      groupId: projection.groupId,
      name: projection.name,
      visibility: projection.visibility,
      role: projection.role,
      joinedAt: projection.joinedAt,
      archivedAt: projection.archivedAt,
      heads: projection.heads,
      version: projection.version,
    });
  };

  /** 提及送到被提及者收件箱（ADR-0281 §3，SIGLA-2293）。测试经 `runInDurableObject` 替换以注入故障。 */
  protected writeMention = async (recipientId: string, delivery: GroupMentionDelivery) => {
    const inbox = this.env.SOCIAL_INBOX;
    if (!inbox) throw new Error("SOCIAL_INBOX binding missing");
    await inbox.getByName(recipientId).applyGroupMention(delivery);
  };

  /** 群邀请送到被邀请人收件箱（ADR-0281 §2，SIGLA-2307）。测试经 `runInDurableObject` 替换以注入故障。 */
  protected writeInvitation = async (recipientId: string, invitation: GroupInboxInvitation) => {
    const inbox = this.env.SOCIAL_INBOX;
    if (!inbox) throw new Error("SOCIAL_INBOX binding missing");
    await inbox.getByName(recipientId).applyGroupInvitation(invitation);
  };

  /** 拒绝 / 撤回后删掉 Requests 里的邀请行。 */
  protected removeInvitation = async (recipientId: string, groupId: string) => {
    const inbox = this.env.SOCIAL_INBOX;
    if (!inbox) throw new Error("SOCIAL_INBOX binding missing");
    await inbox.getByName(recipientId).removeGroupInvitation(groupId);
  };

  /** 60 秒合并摘要送到本人收件箱（ADR-0281 §6，SIGLA-2307）；失败由队列退避重投。 */
  protected writeDigest = async (recipientId: string, delivery: GroupDigestDelivery) => {
    const inbox = this.env.SOCIAL_INBOX;
    if (!inbox) throw new Error("SOCIAL_INBOX binding missing");
    await inbox.getByName(recipientId).applyGroupDigest(delivery);
  };

  /** 归档判据用的时钟（SIGLA-2296）。测试经 `runInDurableObject` 拨快，让热窗口里的消息「过了 72 小时」。 */
  protected clock: () => number = () => Date.now();

  /** 归档写 R2 失败后，到这个时刻前不再重试（内存；冷启即清，最多多试一次）。 */
  private archiveRetryAt = 0;

  /** 分片名册（内存）。测试经 `runInDurableObject` 换成小容量的，让两条连接分到两个分片。 */
  protected fanoutRoster: GroupFanoutRoster = createGroupFanoutRoster();

  private readonly fanoutBatcher = createGroupBatcher<FanoutItem>({
    windowMs: GROUP_FANOUT_BATCH_MS,
    flush: (items) => this.deliverToShards(items),
  });

  private fanoutStats: GroupFanoutStats = EMPTY_FANOUT_STATS;
  /** 签名 URL 缓存：只在同一个过期窗口内有效（窗口一变整表作废）。 */
  private signedUrls = new Map<string, string>();
  private signedUrlsExpiry = 0;
  private fanoutStatsSince = Date.now();
  /** 本实例的启动时刻：名册在内存里，冷启后要等一个节拍的汇报才复原（见 deliverToShards）。 */
  private readonly startedAt = Date.now();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    migrateChannelSchema(ctx.storage, GROUP_SCHEMA_MIGRATIONS, () => new Date());
  }

  async create(
    input: CreateUserGroupInput,
  ): Promise<GroupOutcome<{ readonly defaultChannelId: string }>> {
    const outcome = createUserGroup(this.ctx.storage, input);
    if (outcome.ok) await this.scheduleProjection();
    return outcome;
  }

  async join(input: {
    readonly userId: string;
    readonly now: string;
    readonly nowMs: number;
    readonly snapshot?: GroupMemberSnapshotInput;
  }): Promise<GroupOutcome<{ readonly role: GroupRole; readonly joined: boolean }>> {
    const outcome = joinGroupMember(this.ctx.storage, input);
    if (outcome.ok && outcome.value.joined) {
      await this.scheduleProjection();
      // 成员数实时更新（SIGLA-2308）：在线的人不用等下次打开群页。
      this.pushProfileChanged();
      // 防突袭自动开启（SIGLA-2303）：staff 频道的系统提示要和这条加入同一批推给有连接的分片。
      const notice = outcome.value.raidNotice;
      if (notice !== undefined) {
        const message = findGroupMessage(this.ctx.storage, notice.channelId, notice.seq);
        if (message !== null)
          this.fanoutBatcher.push({ kind: "message", message, audience: "staff" });
      }
    }
    return outcome;
  }

  /** 领票时刷新成员行的信任档 / 合规快照（ADR-0282 §3 §8）：信任档 24 小时有效，撤权与同意每次覆盖。 */
  refreshMemberSnapshot(input: {
    readonly userId: string;
    readonly trustTier: GroupMemberSnapshotInput["trustTier"];
    readonly snapshotAtMs: number;
    readonly suspended: boolean;
    readonly suspendedUntil?: string | null;
    readonly termsAccepted: boolean;
  }): void {
    refreshGroupMemberSnapshot(this.ctx.storage, input);
  }

  /** 群审核设置的可读快照（SIGLA-2303）：白名单追加项、群屏蔽词、防突袭到期。 */
  moderationSettings(userId: string, nowMs: number): GroupModerationSettingsView | null {
    if (groupMemberRole(this.ctx.storage, userId) === null) return null;
    return groupModerationSettingsView(this.ctx.storage, nowMs);
  }

  /** 手动开 / 关防突袭（moderator 及以上；ADR-0282 §2 §4）。 */
  setRaidMode(input: {
    readonly userId: string;
    readonly active: boolean;
    readonly durationSeconds?: unknown;
    readonly now: string;
    readonly nowMs: number;
  }): GroupModerationWriteResult {
    return setGroupRaidMode(this.ctx.storage, input);
  }

  /** 追加一条群白名单域名（admin 及以上；平台黑名单恒拒）。 */
  appendLinkHost(input: {
    readonly userId: string;
    readonly host: unknown;
    readonly now: string;
    readonly nowMs: number;
  }): GroupModerationWriteResult {
    return appendGroupLinkHostForGroup(this.ctx.storage, input);
  }

  /** 移除一条群白名单域名（admin 及以上，SIGLA-2329）。 */
  removeLinkHost(input: {
    readonly userId: string;
    readonly host: unknown;
    readonly now: string;
  }): GroupModerationWriteResult {
    return removeGroupLinkHostForGroup(this.ctx.storage, input);
  }

  /** 整份替换群屏蔽词（admin 及以上）。 */
  replaceBlockedTerms(input: {
    readonly userId: string;
    readonly terms: unknown;
    readonly now: string;
    readonly nowMs: number;
  }): GroupModerationWriteResult {
    return replaceGroupBlockedTermsForGroup(this.ctx.storage, input);
  }

  /**
   * 删消息 / 标待审 / 解除待审（SIGLA-2305）：权限在应用层判，删消息走 SIGLA-2294 / 2296 的抹除通路
   *（热窗口变更推分片、图片对象回收、归档段重写）。被处置作者收到通知（实时帧 + 群视图）。
   */
  async moderateMessage(input: {
    readonly userId?: string;
    /** 运营台按人身份（ADR-0283 §3 §5）：给了就以运营身份处置任何群。 */
    readonly operatorId?: string;
    /** 运营动作经哪个面；省略 = 运营台。 */
    readonly via?: "console" | "persona";
    readonly channelId: string;
    readonly seq: number;
    readonly action: "message_remove" | "message_hold" | "message_release";
    readonly reason: GroupModerationReason;
    readonly detail: string | null;
    readonly now: string;
  }) {
    const actor = groupModerationActorOf(this.ctx.storage, input);
    if (actor === null) return { ok: false as const, error: "FORBIDDEN" as const };
    const outcome = moderateGroupMessage(this.ctx.storage, {
      actor,
      channelId: input.channelId,
      seq: input.seq,
      action: input.action,
      reason: input.reason,
      detail: input.detail,
      now: input.now,
    });
    if (!outcome.ok) return outcome;
    if (outcome.erasure !== null) await this.afterErasure(outcome.erasure);
    else if (outcome.message !== null && outcome.audience !== null)
      this.fanoutBatcher.push({
        kind: "change",
        message: outcome.message,
        audience: outcome.audience,
      });
    if (outcome.notice !== null)
      this.fanoutBatcher.push({
        kind: "notice",
        userId: outcome.message?.senderId ?? input.userId ?? input.operatorId ?? "",
        notice: outcome.notice,
      });
    return outcome;
  }

  /**
   * 禁言 / 移出 / 封禁 / 解封（SIGLA-2305）：封禁与移出按 userId 关闭在线连接（分片先发撤权帧），
   * 成员关系变了就排一次投影；被处置者收到通知。
   */
  async moderateMember(input: {
    readonly userId?: string;
    /** 运营台按人身份（ADR-0283 §3 §5）：给了就以运营身份处置任何群。 */
    readonly operatorId?: string;
    /** 运营动作经哪个面；省略 = 运营台。 */
    readonly via?: "console" | "persona";
    readonly targetUserId: string;
    readonly action:
      "member_timeout" | "member_untimeout" | "member_kick" | "member_ban" | "member_unban";
    readonly reason: GroupModerationReason;
    readonly detail: string | null;
    readonly durationSeconds?: number;
    readonly now: string;
    readonly nowMs: number;
  }) {
    const actor = groupModerationActorOf(this.ctx.storage, input);
    if (actor === null) return { ok: false as const, error: "FORBIDDEN" as const };
    const outcome = moderateGroupMember(this.ctx.storage, {
      actor,
      targetUserId: input.targetUserId,
      action: input.action,
      reason: input.reason,
      detail: input.detail,
      ...(input.durationSeconds === undefined ? {} : { durationSeconds: input.durationSeconds }),
      now: input.now,
      nowMs: input.nowMs,
    });
    if (!outcome.ok) return outcome;
    if (outcome.revoked !== null)
      this.fanoutBatcher.push({
        kind: "revoke",
        userId: input.targetUserId,
        reason: outcome.revoked,
      });
    if (outcome.notice !== null)
      this.fanoutBatcher.push({
        kind: "notice",
        userId: input.targetUserId,
        notice: outcome.notice,
      });
    // 成员行变了就要刷投影（移出 / 封禁删行，禁言 / 解除禁言改 timed_out_until，SIGLA-2334）；
    // 没有待投的条目时 scheduleProjection 自己跳过。
    await this.scheduleProjection();
    return outcome;
  }

  /**
   * 申诉成立后撤销原处置（SIGLA-2311）：运营身份或本群 admin 可调；只回滚仍可回滚的处置。
   */
  async reverseDisposition(input: {
    readonly userId?: string;
    readonly operatorId?: string;
    readonly via?: "console" | "persona";
    readonly kind: DispositionKind;
    readonly targetUserId: string | null;
    readonly channelId: string | null;
    readonly seq: number | null;
    readonly reason: GroupModerationReason;
    readonly now: string;
  }) {
    const actor = groupModerationActorOf(this.ctx.storage, input);
    if (actor === null) return { ok: false as const, error: "FORBIDDEN" as const };
    if (actor.kind === "member" && actor.role !== "admin" && actor.role !== "owner")
      return { ok: false as const, error: "FORBIDDEN" as const };
    const result = reverseGroupDisposition(this.ctx.storage, {
      actor,
      kind: input.kind,
      targetUserId: input.targetUserId,
      channelId: input.channelId,
      seq: input.seq,
      reason: input.reason,
      now: input.now,
    });
    // 恢复的消息（删除 / 待审被撤销，SIGLA-2344）推给在线连接，与审核改动同一条「change」通路。
    if (result.message !== null && result.audience !== null)
      this.fanoutBatcher.push({
        kind: "change",
        message: result.message,
        audience: result.audience,
      });
    // 撤销禁言会改成员行（timed_out_until），投影随之刷新。
    await this.scheduleProjection();
    return { ok: true as const, reversed: result.reversed };
  }

  /** 开 / 关频道慢速模式（moderator 及以上 / 运营）。 */
  setSlowMode(input: {
    readonly userId?: string;
    readonly operatorId?: string;
    readonly via?: "console" | "persona";
    readonly channelId: string;
    readonly seconds: number;
    readonly reason: GroupModerationReason;
    readonly detail: string | null;
    readonly now: string;
  }) {
    const actor = groupModerationActorOf(this.ctx.storage, input);
    if (actor === null) return { ok: false as const, error: "FORBIDDEN" as const };
    return setGroupSlowMode(this.ctx.storage, {
      actor,
      channelId: input.channelId,
      seconds: input.seconds,
      reason: input.reason,
      detail: input.detail,
      now: input.now,
    });
  }

  /**
   * 社交撤权在群内生效（ADR-0282 §8）：成员行镜像 + 通知；撤权时按 userId 关闭 / 降级在线连接。
   * 由运营接口对用户所在的每个群各调一次。
   */
  applySocialSuspension(input: {
    readonly userId: string;
    readonly suspended: boolean;
    readonly until?: string | null;
    readonly noticeId?: string;
    readonly now: string;
  }) {
    const outcome = applyGroupSocialSuspension(this.ctx.storage, input);
    if (input.suspended)
      this.fanoutBatcher.push({ kind: "revoke", userId: input.userId, reason: "suspended" });
    if (outcome.notice !== null)
      this.fanoutBatcher.push({
        kind: "notice",
        userId: input.userId,
        notice: outcome.notice,
      });
    return outcome;
  }

  /** 我收到的处置通知（新 → 旧）；非本人不查。 */
  notices(userId: string, limit = 20): readonly GroupNoticeView[] {
    return readGroupMemberNotices(this.ctx.storage, userId, limit);
  }

  /**
   * 运营账号的运营权限变了（停用，ADR-0283 §6，SIGLA-2312）：让在线客户端重拉群视图，
   * 把 `@all` 等能力降级成普通成员。连接本身不带运营权限，写路径仍每次现查。
   */
  personaAccessChanged(): void {
    this.pushProfileChanged();
  }

  /** 群治理审计（moderator 及以上的管理面板 / 运营复核）。 */
  governanceAudit(userId: string, limit = 50) {
    const role = groupMemberRole(this.ctx.storage, userId);
    if (role === null || (role !== "owner" && role !== "admin" && role !== "moderator"))
      return null;
    return readGroupGovernanceAudit(this.ctx.storage, limit);
  }

  /** 运营台的群标识与取缔（ADR-0283 §5，SIGLA-2313）：角色由运营台路由判，这里只执行并写群审计。 */
  async opsFlags(input: {
    readonly actor: GroupModerationActor;
    readonly patch: GroupOpsFlagPatch;
    readonly reason: GroupModerationReason;
    readonly detail: string | null;
    readonly now: string;
    readonly nowMs: number;
  }): Promise<
    GroupOpsOutcome<{
      readonly official: boolean;
      readonly scam: boolean;
      readonly impersonation: boolean;
    }>
  > {
    const outcome = setGroupOpsFlags(this.ctx.storage, input);
    if (outcome.ok) await this.scheduleProjection();
    return outcome;
  }

  /** 取缔 / 撤销取缔自建群：取缔 = 归档 + banned_at（只读、退出发现），撤销清回可发言 / 可发现。 */
  async opsBan(input: {
    readonly actor: GroupModerationActor;
    readonly banned: boolean;
    readonly reason: GroupModerationReason;
    readonly detail: string | null;
    readonly now: string;
    readonly nowMs: number;
  }): Promise<GroupOpsOutcome<{ readonly banned: boolean; readonly archivedAt: string | null }>> {
    const outcome = setGroupBanned(this.ctx.storage, input);
    if (outcome.ok) await this.scheduleProjection();
    return outcome;
  }

  /** 运营台群详情：状态 + 群资料 + staff + 群治理审计（路由已鉴权，不按群角色过滤）。 */
  opsDetail(): ReturnType<typeof readGroupOpsDetail> {
    return readGroupOpsDetail(this.ctx.storage);
  }

  /** 运营台审计页按群键并入本群治理审计（SIGLA-2347）：时间窗 / 按人 / keyset 游标由 Worker 合并多群。 */
  opsAudit(query: GroupGovernanceAuditQuery): readonly GroupOpsAuditView[] {
    return queryGroupGovernanceAudit(this.ctx.storage, query).map(withoutMessageSnapshot);
  }

  /** 删除前的墓碑快照（ADR-0279 §4，SIGLA-2345）：保留期作业在清空存储前写进 SOCIAL_DB。 */
  opsTombstone(): ReturnType<typeof readGroupTombstoneSnapshot> {
    return readGroupTombstoneSnapshot(this.ctx.storage);
  }

  /**
   * 连接时注入平台词表 / 链接白名单与自动群模板当前版本（SIGLA-2314 / 2346）：发送路径同步读，
   * 在线连接重连后识别新版本。
   */
  configurePlatform(input: {
    readonly blockedTermsJson: string;
    readonly linkHostsJson: string;
    readonly version: number;
    readonly templateJson?: string | null;
    readonly now: string;
  }): void {
    configureGroupPlatform(this.ctx.storage, input);
  }

  /** 运营台自动群配置（模板单群覆盖 / 合并目标 / 官方标识）。 */
  opsAutoConfig(): {
    readonly config: NonNullable<ReturnType<typeof readGroupAutoConfig>>;
    readonly audit: ReturnType<typeof readGroupConfigAudit>;
  } | null {
    const config = readGroupAutoConfig(this.ctx.storage);
    return config === null ? null : { config, audit: readGroupConfigAudit(this.ctx.storage) };
  }

  /** 模板单群覆盖改一个字段（SIGLA-2346）；频道名 / 默认频道慢速当场改到本群频道上。 */
  async opsSetTemplateOverride(input: {
    readonly actor: GroupModerationActor;
    readonly field: string;
    readonly value: unknown;
    readonly note: string;
    readonly now: string;
    readonly nowMs: number;
  }) {
    const outcome = setGroupTemplateOverride(this.ctx.storage, input);
    if (outcome.ok) {
      await this.scheduleProjection();
      this.pushProfileChanged();
    }
    return outcome;
  }

  /** 合并 A → B：A 归档只读 + 群头跳转；绑定改指由 D1 登记在路由里先做。 */
  async opsRedirect(input: {
    readonly actor: GroupModerationActor;
    readonly targetGroupId: string;
    readonly targetName: string;
    readonly now: string;
    readonly nowMs: number;
  }) {
    const outcome = setGroupRedirect(this.ctx.storage, input);
    if (outcome.ok) await this.scheduleProjection();
    return outcome;
  }

  /** 任命 / 撤销自动群 / 官方群 moderator（真实成员行）。 */
  async opsSetModerator(input: {
    readonly actor: GroupModerationActor;
    readonly targetUserId: string;
    readonly role: GroupRole;
    readonly note?: string | null;
    readonly now: string;
    readonly nowMs: number;
  }) {
    const outcome = setGroupModerator(this.ctx.storage, input);
    if (outcome.ok) await this.scheduleProjection();
    return outcome;
  }

  /** 建官方群（origin = user + official，owner = 系统身份）。 */
  async opsCreateOfficialGroup(input: Parameters<typeof createOfficialGroup>[1]) {
    const outcome = createOfficialGroup(this.ctx.storage, input);
    if (outcome.ok) await this.scheduleProjection();
    return outcome;
  }

  /** 运营给官方群设图标（R2 对象已写好；SIGLA-2346）。 */
  async opsSetOfficialGroupIcon(input: Parameters<typeof setOfficialGroupIcon>[1]) {
    const outcome = setOfficialGroupIcon(this.ctx.storage, input);
    if (outcome.ok) {
      await this.scheduleProjection();
      this.pushProfileChanged();
    }
    return outcome;
  }

  async leave(input: {
    readonly userId: string;
    readonly nowMs: number;
  }): Promise<GroupOutcome<{ readonly left: boolean }>> {
    const outcome = leaveGroupMember(this.ctx.storage, input);
    if (outcome.ok && outcome.value.left) {
      await this.scheduleProjection();
      this.pushProfileChanged();
    }
    return outcome;
  }

  /** 建邀请链接（admin 及以上；私密群，SIGLA-2307）。 */
  async createInviteLink(input: {
    readonly actorId: string;
    readonly ttl: "1d" | "7d" | "30d" | "never";
    readonly maxUses: number | null;
    readonly now: string;
    readonly nowMs: number;
  }): Promise<GroupOutcome<GroupInviteLinkView>> {
    const outcome = createGroupInviteLink(this.ctx.storage, input);
    if (outcome.ok) await this.scheduleProjection();
    return outcome;
  }

  revokeInviteLink(input: {
    readonly actorId: string;
    readonly token: string;
    readonly now: string;
    readonly nowMs: number;
  }): GroupOutcome<GroupInviteLinkView> {
    return revokeGroupInviteLink(this.ctx.storage, input);
  }

  inviteLinks(input: {
    readonly actorId: string;
    readonly nowMs: number;
  }): GroupOutcome<readonly GroupInviteLinkView[]> {
    return groupInviteLinksOf(this.ctx.storage, input);
  }

  /** 邀请链接落地页的公开预览（非成员也能读）。 */
  invitePreview(token: string, nowMs: number): GroupInvitePreview | null {
    return groupInvitePreview(this.ctx.storage, { token, nowMs });
  }

  /** 经邀请链接进群 / 生成入群申请（ADR-0278 §7）。 */
  async joinByInvite(input: {
    readonly token: string;
    readonly userId: string;
    readonly now: string;
    readonly nowMs: number;
    readonly snapshot?: GroupMemberSnapshotInput;
  }): Promise<GroupOutcome<GroupInviteJoinResponse>> {
    const outcome = joinGroupViaInvite(this.ctx.storage, input);
    if (outcome.ok && outcome.value.status === "joined") {
      await this.scheduleProjection();
      this.pushProfileChanged();
    }
    return outcome;
  }

  joinRequests(actorId: string): GroupOutcome<readonly GroupJoinRequestView[]> {
    return groupJoinRequestsOf(this.ctx.storage, { actorId });
  }

  /** 审批 / 拒绝入群申请（moderator 及以上）：通过后成员关系投影进 outbox。 */
  async decideJoinRequest(input: {
    readonly actorId: string;
    readonly requestId: string;
    readonly action: "approve" | "reject";
    readonly now: string;
    readonly nowMs: number;
    readonly snapshot?: GroupMemberSnapshotInput;
  }): Promise<GroupOutcome<{ readonly joined: boolean }>> {
    const outcome = decideGroupJoinRequest(this.ctx.storage, input);
    if (!outcome.ok) return outcome;
    if (outcome.value.joined) {
      await this.scheduleProjection();
      this.pushProfileChanged();
    }
    return { ok: true, value: { joined: outcome.value.joined } };
  }

  /** 邀请指定用户前的群内预检（SIGLA-2329，只读）：null = 群内状态允许。 */
  invitationPrecheck(input: {
    readonly actorId: string;
    readonly inviteeId: string;
  }): GroupInvitationPrecheckReason | null {
    return groupInvitationPrecheck(this.ctx.storage, input);
  }

  /** 成员邀请指定用户（受对方群邀请策略约束，策略在 Worker 判）；邀请行投进对方收件箱。 */
  async inviteMember(input: {
    readonly actorId: string;
    readonly inviteeId: string;
    /** 邀请人展示名快照（Worker 从公开资料取，SIGLA-2329）。 */
    readonly inviterName?: string | null;
    readonly now: string;
    readonly nowMs: number;
  }): Promise<GroupOutcome<GroupInvitationView>> {
    const outcome = inviteGroupMember(this.ctx.storage, input);
    if (!outcome.ok) return outcome;
    await this.writeInvitation(input.inviteeId, {
      groupId: this.name(),
      invitationId: outcome.value.view.invitationId,
      name: outcome.value.name,
      visibility: outcome.value.visibility,
      inviterId: input.actorId,
      invitedAt: outcome.value.view.createdAt,
      expiresAt: outcome.value.view.expiresAt,
      iconUrl: outcome.value.iconUrl,
      memberCount: outcome.value.memberCount,
      inviterName: input.inviterName ?? null,
      version: 1,
    });
    return { ok: true, value: outcome.value.view };
  }

  /** 接受 / 拒绝群邀请（被邀请人本人）：接受走成员关系投影，拒绝删掉对方 Requests 里的行。 */
  async respondInvitation(input: {
    readonly userId: string;
    readonly invitationId: string;
    readonly accept: boolean;
    readonly now: string;
    readonly nowMs: number;
    readonly snapshot?: GroupMemberSnapshotInput;
  }): Promise<GroupOutcome<{ readonly joined: boolean }>> {
    const outcome = respondGroupInvitation(this.ctx.storage, input);
    if (!outcome.ok) return outcome;
    if (outcome.value.joined) {
      await this.scheduleProjection();
      this.pushProfileChanged();
    } else await this.removeInvitation(input.userId, this.name());
    return { ok: true, value: { joined: outcome.value.joined } };
  }

  /** 私密群「需要审批」开关（admin 及以上）。 */
  setApprovalRequired(input: {
    readonly actorId: string;
    readonly approvalRequired: boolean;
    readonly nowMs: number;
  }): GroupOutcome<{ readonly approvalRequired: boolean }> {
    return setGroupApprovalRequired(this.ctx.storage, input);
  }

  /** 频道 / 群资料 / 角色变更成功后广播一帧，在线客户端重拉群视图（SIGLA-2308）。 */
  private pushProfileChanged(): void {
    this.fanoutBatcher.push({ kind: "profile" });
  }

  /** admin 新建频道（ADR-0278 §6）。 */
  async createChannel(input: {
    readonly actorId: string;
    readonly name: unknown;
    readonly audience: ChannelAudience;
    readonly postPolicy: ChannelPostPolicy;
    readonly operator?: boolean;
    readonly now: string;
    readonly nowMs: number;
  }): Promise<GroupOutcome<GroupChannelView>> {
    const outcome = createGroupChannel(this.ctx.storage, input);
    if (outcome.ok) {
      this.pushProfileChanged();
      await this.scheduleProjection();
    }
    return outcome;
  }

  /** admin 改频道名 / 受众 / 发言权。 */
  async updateChannel(input: {
    readonly actorId: string;
    readonly channelId: string;
    readonly name?: unknown;
    readonly audience?: ChannelAudience;
    readonly postPolicy?: ChannelPostPolicy;
    readonly operator?: boolean;
    readonly nowMs: number;
  }): Promise<GroupOutcome<GroupChannelView>> {
    const outcome = updateGroupChannel(this.ctx.storage, input);
    if (outcome.ok) {
      this.pushProfileChanged();
      await this.scheduleProjection();
    }
    return outcome;
  }

  /** admin 删频道（软删，默认频道不可删）。 */
  async deleteChannel(input: {
    readonly actorId: string;
    readonly channelId: string;
    readonly now: string;
    readonly nowMs: number;
  }): Promise<GroupOutcome<{ readonly channelId: string }>> {
    const outcome = deleteGroupChannel(this.ctx.storage, input);
    if (outcome.ok) {
      this.pushProfileChanged();
      await this.scheduleProjection();
    }
    return outcome;
  }

  /** admin 改群名；保护词与建群同一口径。 */
  async rename(input: {
    readonly actorId: string;
    readonly name: unknown;
    readonly operator?: boolean;
    readonly nowMs: number;
  }): Promise<GroupOutcome<{ readonly name: string }>> {
    const outcome = renameGroup(this.ctx.storage, input);
    if (outcome.ok) {
      this.pushProfileChanged();
      await this.scheduleProjection();
    }
    return outcome;
  }

  /** 改群简介（admin 及以上，自建群，SIGLA-2329）。 */
  async setDescription(input: {
    readonly actorId: string;
    readonly description: unknown;
    readonly nowMs: number;
  }): Promise<GroupOutcome<{ readonly description: string | null }>> {
    const outcome = setGroupDescription(this.ctx.storage, input);
    if (outcome.ok) {
      this.pushProfileChanged();
      await this.scheduleProjection();
    }
    return outcome;
  }

  /** 换 / 清群图标的版本 ID（admin 及以上，自建群，SIGLA-2329）；回旧 ID 供 Worker 删旧对象。 */
  async setIcon(input: {
    readonly actorId: string;
    readonly iconId: string | null;
    readonly nowMs: number;
  }): Promise<
    GroupOutcome<{ readonly iconId: string | null; readonly previousIconId: string | null }>
  > {
    const outcome = setGroupIcon(this.ctx.storage, input);
    if (outcome.ok) {
      this.pushProfileChanged();
      await this.scheduleProjection();
    }
    return outcome;
  }

  /** Worker 收图标字节前的权限预检（SIGLA-2329）。 */
  canSetIcon(actorId: string): GroupOutcome<null> {
    return canSetGroupIcon(this.ctx.storage, actorId);
  }

  /**
   * 公开 ↔ 私密切换（admin 及以上，自建群，SIGLA-2329）：私密转公开自动批准待审申请、作废全部邀请链接；
   * 公开转私密断开在线访客。
   */
  async setVisibility(input: {
    readonly actorId: string;
    readonly visibility: GroupVisibility;
    readonly now: string;
    readonly nowMs: number;
  }): Promise<GroupOutcome<GroupVisibilityChange>> {
    const outcome = setGroupVisibility(this.ctx.storage, input);
    if (outcome.ok) {
      this.pushProfileChanged();
      if (input.visibility === "private") this.fanoutBatcher.push({ kind: "revokeVisitors" });
      await this.scheduleProjection();
    }
    return outcome;
  }

  /** 封禁名单（admin 及以上，SIGLA-2329）。成员列表改走 SOCIAL_DB 投影，不再经群 DO。 */
  bans(actorId: string): GroupOutcome<readonly GroupBanView[]> {
    return listGroupBans(this.ctx.storage, { actorId });
  }

  /** 任免 moderator / admin（高一级才能动低一级）。 */
  async setMemberRole(input: {
    readonly actorId: string;
    readonly targetUserId: string;
    readonly role: "admin" | "moderator" | "member";
    readonly nowMs: number;
  }): Promise<GroupOutcome<{ readonly role: GroupRole }>> {
    const outcome = setGroupMemberRole(this.ctx.storage, input);
    if (outcome.ok) {
      this.pushProfileChanged();
      await this.scheduleProjection();
    }
    return outcome;
  }

  /** owner 转让（自建群）。 */
  async transferOwner(input: {
    readonly actorId: string;
    readonly targetUserId: string;
    readonly nowMs: number;
  }): Promise<GroupOutcome<{ readonly ownerId: string; readonly myRole: GroupRole }>> {
    const outcome = transferGroupOwnership(this.ctx.storage, input);
    if (outcome.ok) {
      this.pushProfileChanged();
      await this.scheduleProjection();
    }
    return outcome;
  }

  /** 解散 = 归档（自建群 owner）；成员只读、退出发现，30 天后由保留期作业删除。 */
  async dissolve(input: {
    readonly actorId: string;
    readonly now: string;
    readonly nowMs: number;
  }): Promise<GroupOutcome<{ readonly archivedAt: string }>> {
    const outcome = dissolveGroup(this.ctx.storage, input);
    if (outcome.ok) {
      this.pushProfileChanged();
      await this.scheduleProjection();
    }
    return outcome;
  }

  /** 收件箱 DO 写回 `all` 订阅镜像（ADR-0281 §6）：权威在本人收件箱，这里只按它写。 */
  setAllSubscription(input: {
    readonly userId: string;
    readonly subscribed: boolean;
    readonly now: string;
  }): { readonly subscribed: boolean } {
    return setGroupAllSubscription(this.ctx.storage, input);
  }

  /** 自动群落地（ADR-0280 §4，SIGLA-2298）：幂等，按群键判是否已落地。 */
  async materialize(
    input: MaterializeAutoGroupInput,
  ): Promise<GroupOutcome<{ readonly materialized: boolean }>> {
    const outcome = materializeAutoGroup(this.ctx.storage, input);
    if (outcome.ok && outcome.value.materialized) await this.scheduleProjection();
    return outcome;
  }

  /**
   * 对账推进生命周期（ADR-0280 §5，SIGLA-2300）：宽限起点 / 归档 / 复活都在本 DO 的事务里落库；
   * 归档或复活时刷新目录与每个成员的收件箱投影。
   */
  async advanceLifecycle(input: {
    readonly anyTradable: boolean;
    readonly hasBindings: boolean;
    readonly nowMs: number;
  }): Promise<{ readonly archived: boolean; readonly revived: boolean }> {
    const outcome = advanceAutoGroupLifecycle(this.ctx.storage, input);
    if (outcome.archived || outcome.revived) await this.scheduleProjection();
    return outcome;
  }

  /**
   * 保留期满删除（ADR-0280 §5，SIGLA-2300）：先给每个成员投递「已不是成员」的收件箱投影，投递完闹钟清空存储。
   * D1 登记与 R2 前缀由 Worker 的对账删（`apps/server` 的 `runAutoGroupReconcile`）。
   */
  async purge(): Promise<void> {
    if (requestAutoGroupPurge(this.ctx.storage, Date.now())) await this.scheduleProjection();
  }

  view(userId: string | null): GroupAuthorityView | null {
    return groupViewFor(this.ctx.storage, userId, this.clock());
  }

  /**
   * 领票判定（ADR-0279 §3 §7）：身份 + 分片（按在线数算 K，分到最空的分片）；null = 群对他不存在。
   * 被封禁者拿 `banned`；访客在分片满载 / 超出 64 分片时降级为轮询，成员永远拿 live（优先保证成员连接）。
   */
  admit(userId: string | null): GroupAdmitDecision | null {
    if (userId !== null && groupIsBanned(this.ctx.storage, userId)) return { kind: "banned" };
    const reader = groupReaderOf(this.ctx.storage, userId);
    if (reader === null) return null;
    const role = reader.kind === "member" ? reader.role : null;
    const now = Date.now();
    const online = this.fanoutRoster.online(now);
    const total = online.members + online.viewers + 1;
    if (role === null && groupVisitorPollRequired(total))
      return { kind: "admit", role: null, shard: 0, mode: "poll" };
    return {
      kind: "admit",
      role,
      shard: this.fanoutRoster.admit(now),
      mode: "live",
    };
  }

  /**
   * 举报一条群消息（ADR-0282 §5，SIGLA-2306）：成员才能举报；同一人对同一条幂等；每人每天 20 次。
   * 证据快照在举报那一刻冻结，图片复制到私有 `group-evidence/<reportId>/<position>`；第三个非新成员举报自动待审。
   */
  async reportMessage(input: {
    readonly reporterId: string;
    readonly channelId: string;
    readonly seq: number;
    readonly reason: ReportReason;
    readonly detail: string | null;
    readonly now: string;
    readonly nowMs: number;
  }): Promise<
    | { readonly ok: true; readonly reportId: string; readonly duplicate: boolean }
    | { readonly ok: false; readonly error: GroupReportError }
  > {
    const plan = planGroupMessageReport(this.ctx.storage, {
      reporterId: input.reporterId,
      channelId: input.channelId,
      seq: input.seq,
      now: input.now,
    });
    if ("error" in plan) return { ok: false, error: plan.error };
    if (plan.duplicate || plan.message === null)
      return { ok: true, reportId: plan.reportId, duplicate: true };
    const message = plan.message;
    const attachments = await this.preserveReportEvidence(
      plan.reportId,
      input.channelId,
      input.seq,
    );
    const evidence: ReportMessageEvidence = {
      messageId: message.id,
      seq: message.seq,
      senderId: message.senderId,
      kind: message.kind,
      body: message.body,
      cardKind: message.cardKind,
      cardRef: null,
      cardPayloadJson: message.card === null ? null : JSON.stringify(message.card),
      replyToSeq: message.replyTo?.seq ?? null,
      createdAt: message.createdAt,
      editedAt: message.editedAt,
      attachments,
      reportedAt: input.now,
    };
    const { autoHold } = commitGroupMessageReport(this.ctx.storage, {
      reporterId: input.reporterId,
      channelId: input.channelId,
      seq: input.seq,
      reportId: plan.reportId,
      reason: input.reason,
      detail: input.detail,
      evidence,
      now: input.now,
      nowMs: input.nowMs,
    });
    if (autoHold) this.autoHoldReportedMessage(input.channelId, input.seq, input.now);
    await this.scheduleProjection();
    return { ok: true, reportId: plan.reportId, duplicate: false };
  }

  /** 复制举报证据里的图片；复制失败只丢副本（元数据仍保留），不让举报失败。 */
  private async preserveReportEvidence(
    reportId: string,
    channelId: string,
    seq: number,
  ): Promise<readonly ReportEvidenceAttachment[]> {
    const bucket = this.env.SOCIAL_GROUP_BUCKET;
    return Promise.all(
      groupReportAttachmentsOf(this.ctx.storage, channelId, seq).map(async (attachment) => {
        const base = {
          position: attachment.position,
          mime: attachment.mime,
          size: attachment.size,
          width: attachment.width,
          height: attachment.height,
        };
        if (bucket === undefined) return { ...base, evidenceKey: null };
        const evidenceKey = groupEvidenceKeyOf(reportId, attachment.position);
        try {
          const object = await bucket.get(attachment.object_key);
          if (object === null) return { ...base, evidenceKey: null };
          await bucket.put(evidenceKey, object.body, {
            httpMetadata: { contentType: attachment.mime },
          });
          return { ...base, evidenceKey };
        } catch (error) {
          console.error(
            JSON.stringify({
              event: "group_report_evidence_failed",
              reportId,
              error: String(error),
            }),
          );
          return { ...base, evidenceKey: null };
        }
      }),
    );
  }

  /** 三条不同的非新成员举报 → 系统身份 AutoMod 标待审（SIGLA-2306 / ADR-0282 §5）。 */
  private autoHoldReportedMessage(channelId: string, seq: number, now: string): void {
    const outcome = moderateGroupMessage(this.ctx.storage, {
      actor: { kind: "system", userId: "automod" },
      channelId,
      seq,
      action: "message_hold",
      reason: "automod",
      detail: "report_threshold",
      now,
    });
    if (!outcome.ok) return;
    if (outcome.message !== null && outcome.audience !== null)
      this.fanoutBatcher.push({
        kind: "change",
        message: outcome.message,
        audience: outcome.audience,
      });
    if (outcome.notice !== null && outcome.message !== null)
      this.fanoutBatcher.push({
        kind: "notice",
        userId: outcome.message.senderId,
        notice: outcome.notice,
      });
  }

  /** 运营看被举报群消息的前后各 N 条（热窗口；已归档返回空，证据快照仍可看）。 */
  messageContext(channelId: string, seq: number, radius: number): readonly GroupMessageView[] {
    const messages: GroupMessageView[] = [];
    for (let current = Math.max(1, seq - radius); current <= seq + radius; current += 1) {
      const message = findGroupMessage(this.ctx.storage, channelId, current);
      if (message !== null) messages.push(message);
    }
    return messages;
  }

  /**
   * 读路径的准入（ADR-0279 §7，SIGLA-2297）：只查封禁与频道可读性，不读正文。
   * 封禁者回 `banned`，私密群非成员 / 不存在的频道回 `denied`。
   */
  access(userId: string | null, channelId: string): GroupChannelAccess {
    return groupChannelAccess(this.ctx.storage, userId, channelId);
  }

  /** 分片连上新连接时要的 hello 内容：读者能看到的各频道最新序号与在线数（含这条连接，不带历史）。 */
  hello(
    userId: string | null,
  ): { readonly heads: readonly GroupChannelHead[]; readonly online: number } | null {
    const reader = groupReaderOf(this.ctx.storage, userId);
    if (reader === null) return null;
    const online = this.fanoutRoster.online(Date.now());
    // 正在建立的这条连接还没被任何汇报计入：算上它自己，第一个进群的人不会看到「0 在线」。
    return {
      heads: groupHeadsFor(this.ctx.storage, reader),
      online: online.members + online.viewers + 1,
    };
  }

  /**
   * 分片每 5 秒的汇报（成员 / 访客分计），回在线总数供分片下发。顺带按节拍把扇出计数写进 Analytics Engine。
   */
  reportShard(input: { readonly shard: number; readonly connections: GroupShardConnections }): {
    readonly online: number;
  } {
    const now = Date.now();
    this.fanoutRoster.report(input.shard, input.connections, now);
    if (now - this.fanoutStatsSince >= GROUP_FANOUT_REPORT_INTERVAL_MS) {
      if (this.fanoutStats.batches > 0)
        recordGroupFanout(this.env.SOCIAL_METRICS, this.name(), this.fanoutStats);
      this.fanoutStats = EMPTY_FANOUT_STATS;
      this.fanoutStatsSince = now;
    }
    const online = this.fanoutRoster.online(now);
    return { online: online.members + online.viewers };
  }

  /**
   * 群头（ADR-0281 §5，SIGLA-2290）：各频道 lastSeq / lastMessageAt + 整群最新一条预览。
   * 这里不做角色过滤——Worker 侧的 5 秒边缘缓存只存一份，按请求者角色过滤后再下发。
   */
  head(): GroupHeadSnapshot | null {
    return groupHeadSnapshot(this.ctx.storage);
  }

  /**
   * 嵌入预览（ADR-0284 §1，SIGLA-2299）：默认频道最新 3 条 + head + 在线数。
   * 在线数来自扇出分片的 5 秒汇报（内存名册，冷启后要等一个节拍才复原，见 `hello`）。
   */
  preview(): GroupPreview | null {
    const snapshot = groupPreviewSnapshot(this.ctx.storage);
    if (snapshot === null) return null;
    const online = this.fanoutRoster.online(Date.now());
    return { ...snapshot, onlineCount: online.members + online.viewers };
  }

  /**
   * 历史一页（ADR-0279 §7）：热窗口部分由这里给（补签图片 URL）；不够一页且更早的已归档，附上 R2 读计划，
   * 由 Worker 直读段补齐——冷历史的正文不经群 DO。
   */
  async history(input: {
    readonly userId: string | null;
    readonly channelId: string;
    readonly before: number | null;
    readonly limit: number;
  }): Promise<GroupHistoryResult | "BANNED" | null> {
    if (input.userId !== null && groupIsBanned(this.ctx.storage, input.userId)) return "BANNED";
    const page = groupHistoryFor(this.ctx.storage, input);
    if (page === null) return null;
    return { ...page, messages: await this.withSignedMedia(page.messages) };
  }

  /**
   * 抹除一条消息（审核删除，ADR-0279 §6）：热窗口软删并推变更帧；已归档的先记抹除（读路径立即生效）、
   * 闹钟重写段。处置流程（谁能删、审计）归 SIGLA-2305；这里只是群 DO 的能力。序号不存在 = false。
   */
  async eraseMessage(input: {
    readonly channelId: string;
    readonly seq: number;
  }): Promise<boolean> {
    const outcome = eraseGroupMessage(this.ctx.storage, {
      ...input,
      now: new Date().toISOString(),
    });
    if (outcome === null) return false;
    await this.afterErasure(outcome);
    return true;
  }

  /**
   * 抹除某个用户在本群的全部消息与图片（账号注销，ADR-0279 §6）：热窗口逐条软删、已归档的按发送者记抹除并重写全部段。
   * 幂等；跨群编排（找出他待过的群、按顺序调用）归注销编排 SIGLA-1925。
   */
  async eraseUser(userId: string): Promise<void> {
    const outcome = eraseGroupUser(this.ctx.storage, {
      userId,
      now: new Date().toISOString(),
    });
    await this.afterErasure(outcome);
  }

  /** 抹除之后：热窗口里变了的推变更帧、置顶变了的推置顶帧，挂闹钟删对象与重写段。 */
  private async afterErasure(outcome: GroupErasureOutcome): Promise<void> {
    for (const change of outcome.changes)
      this.fanoutBatcher.push({
        kind: "change",
        message: change.message,
        audience: change.audience,
      });
    for (const pinned of outcome.pinChannels) this.fanoutBatcher.push({ kind: "pins", ...pinned });
    await this.scheduleMediaWork();
    await this.scheduleArchiveWork();
  }

  /**
   * 领一张图片上传票据（SIGLA-2294，PRD §E）：Worker 验完身份 / 魔数 / CSAM 后调用，拿 key 写 R2。
   * 资格与发送同一套现场判定；票据过期时刻挂上闹钟，到点没用的由 alarm 回收。
   */
  async createMediaUpload(input: {
    readonly userId: string;
    readonly channelId: string;
    readonly uploadId: string;
    readonly mime: DmImageMime;
    readonly size: number;
    readonly width: number | null;
    readonly height: number | null;
  }): Promise<GroupMediaUploadOutcome> {
    const nowMs = Date.now();
    const outcome = createGroupMediaUpload(this.ctx.storage, {
      ...input,
      now: new Date(nowMs).toISOString(),
      nowMs,
    });
    if (outcome.ok) await this.scheduleMediaWork();
    return outcome;
  }

  /** 字节已写进 R2：标完成。false = 票据不属于该成员 / 已过期（调用方删掉刚写的对象）。 */
  completeMediaUpload(input: {
    readonly userId: string;
    readonly token: string;
    readonly size: number;
  }): boolean {
    const nowMs = Date.now();
    return completeGroupMediaUpload(this.ctx.storage, {
      ...input,
      now: new Date(nowMs).toISOString(),
      nowMs,
    });
  }

  /** 写 R2 失败：删掉票据。 */
  discardMediaUpload(userId: string, token: string): void {
    discardGroupMediaUpload(this.ctx.storage, { userId, token });
  }

  /** 会话读的授权（私密群 / staff 频道 / 签名回落）：读得到且 visible → 对象坐标；否则 null（Worker 回 404）。 */
  mediaObjectFor(
    userId: string | null,
    messageId: string,
    position: number,
  ): { readonly objectKey: string; readonly mime: DmImageMime } | null {
    return groupMediaObjectFor(this.ctx.storage, { userId, messageId, position });
  }

  /** 某频道的置顶列表（归档群照常；读不到 → null）。 */
  pins(userId: string | null, channelId: string): readonly GroupPinView[] | null {
    return groupPinsFor(this.ctx.storage, { userId, channelId });
  }

  /**
   * 分片合批转来的写（ADR-0279 §2，50 ms 一批）：按到达顺序逐条定序，结果与入参一一对应。
   * 发言 / 编辑 / 删除 / 表情 / 置顶的资格在这里现场判定，不看票据里的角色快照。
   * 新消息落库后进扇出合批；重发的幂等命中不再广播；被改写的那条进变更帧。
   */
  async submitBatch(submissions: readonly GroupSubmission[]): Promise<GroupSubmissionResult[]> {
    // 作者撤回已归档的消息：热窗口里没有这一行，先从 R2 段读出记录（判归属、给墓碑视图），再进同步定序。
    const archivedRecords = await this.archivedRecordsFor(submissions);
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const results = submissions.map((input): GroupSubmissionResult => {
      if (input.method === "send") {
        const stats: PostGroupMessageStats = {};
        const result = postGroupMessage(
          this.ctx.storage,
          {
            senderId: input.senderId,
            clientMessageId: input.clientMessageId,
            channelId: input.channelId,
            body: input.body,
            ...(input.replyToSeq === undefined ? {} : { replyToSeq: input.replyToSeq }),
            ...(input.mentions === undefined ? {} : { mentions: input.mentions }),
            ...(input.cashtags === undefined ? {} : { cashtags: input.cashtags }),
            ...(input.attachments === undefined ? {} : { attachments: input.attachments }),
            ...(input.card === undefined || input.card === null
              ? {}
              : { card: input.card as DmCardInput }),
            ...(input.operatorId === undefined ? {} : { operatorId: input.operatorId }),
            now,
            nowMs,
          },
          stats,
        );
        recordGroupSendRule(
          this.env.SOCIAL_METRICS,
          this.name(),
          result.ok ? "ok" : result.error,
          stats.ruleMs ?? 0,
        );
        if (!result.ok) {
          // AutoMod 自动禁言（SIGLA-2305）：给本人推一条处置通知，其它连接 / 下次重连都能看到。
          if (result.autoModMutedUntilMs !== undefined) {
            const [notice] = readGroupMemberNotices(this.ctx.storage, input.senderId, 1);
            if (notice !== undefined)
              this.fanoutBatcher.push({ kind: "notice", userId: input.senderId, notice });
          }
          return result;
        }
        if (!result.duplicate)
          this.fanoutBatcher.push({
            kind: "message",
            message: result.message,
            audience: result.audience,
          });
        // 私密群 `all` 摘要（ADR-0281 §6，SIGLA-2307）：镜像里有别人的话，进 60 秒合并队列。
        if (!result.duplicate) recordGroupDigestMessage(this.ctx.storage, result.message, nowMs);
        return { ok: true, kind: "message", message: result.message, audience: result.audience };
      }
      const channelId = typeof input.channelId === "string" ? input.channelId : "";
      const seq = typeof input.seq === "number" ? input.seq : -1;
      if (input.method === "pin" || input.method === "unpin") {
        const result = setGroupPin(this.ctx.storage, {
          userId: input.senderId,
          channelId,
          seq,
          pinned: input.method === "pin",
          now,
        });
        if (!result.ok) return result;
        this.fanoutBatcher.push({
          kind: "pins",
          channelId,
          pins: result.pins,
          audience: result.audience,
        });
        return { ok: true, kind: "pins", pins: result.pins, audience: result.audience };
      }
      // 剩下的只有 edit / unsend / react（pin 两档已在上面的分支里返回）：逐个收窄。
      if (input.method === "edit") {
        const result = editGroupMessage(this.ctx.storage, {
          userId: input.senderId,
          channelId,
          seq,
          body: input.body,
          ...(input.mentions === undefined ? {} : { mentions: input.mentions }),
          ...(input.cashtags === undefined ? {} : { cashtags: input.cashtags }),
          ...(input.operatorId === undefined ? {} : { operatorId: input.operatorId }),
          now,
          nowMs,
        });
        if (!result.ok) return result;
        this.fanoutBatcher.push({
          kind: "change",
          message: result.message,
          audience: result.audience,
        });
        for (const related of result.related ?? [])
          this.fanoutBatcher.push({
            kind: "change",
            message: related,
            audience: result.audience,
          });
        return { ok: true, kind: "message", message: result.message, audience: result.audience };
      }
      if (input.method === "unsend") {
        const hotResult = unsendGroupMessage(this.ctx.storage, {
          userId: input.senderId,
          channelId,
          seq,
          now,
        });
        const result =
          !hotResult.ok && hotResult.error === "MESSAGE_ARCHIVED"
            ? unsendArchivedGroupMessage(this.ctx.storage, {
                userId: input.senderId,
                channelId,
                seq,
                record: archivedRecords.get(`${channelId}:${seq}`) ?? null,
                now,
              })
            : hotResult;
        if (!result.ok) return result;
        this.fanoutBatcher.push({
          kind: "change",
          message: result.message,
          audience: result.audience,
        });
        for (const related of result.related ?? [])
          this.fanoutBatcher.push({
            kind: "change",
            message: related,
            audience: result.audience,
          });
        return { ok: true, kind: "message", message: result.message, audience: result.audience };
      }
      const result = reactToGroupMessage(this.ctx.storage, {
        userId: input.senderId,
        channelId,
        seq,
        emoji: input.emoji,
        active: input.active === true,
        now,
      });
      if (!result.ok) return result;
      if (result.changed !== false)
        this.fanoutBatcher.push({
          kind: "change",
          message: result.message,
          audience: result.audience,
        });
      return { ok: true, kind: "message", message: result.message, audience: result.audience };
    });
    if (
      results.some(
        (result, index) =>
          result.ok && result.kind === "message" && submissions[index]?.method === "send",
      )
    )
      await this.scheduleProjection();
    // 删了带图的消息：对象进了删除 outbox，挂闹钟删 R2；撤回了已归档的消息：段待重写，挂归档闹钟。
    if (results.some((result, index) => result.ok && submissions[index]?.method === "unsend")) {
      await this.scheduleMediaWork();
      await this.scheduleArchiveWork();
    }
    // 新消息让热窗口最老一条有了到期时刻：挂归档闹钟（已挂的更早闹钟保留）。
    if (results.some((result, index) => result.ok && submissions[index]?.method === "send"))
      await this.scheduleArchiveWork();
    await this.scheduleDigestWork();
    return Promise.all(
      results.map(async (result): Promise<GroupSubmissionResult> => {
        if (!result.ok || result.kind !== "message" || result.message.attachments.length === 0)
          return result;
        const [message] = await this.withSignedMedia([result.message]);
        return { ...result, message: message ?? result.message };
      }),
    );
  }

  /** 撤回目标已封进 R2 的那些：读出所在段、取出这一条（读不到 = 没有，撤回回 MESSAGE_NOT_FOUND）。 */
  private async archivedRecordsFor(
    submissions: readonly GroupSubmission[],
  ): Promise<Map<string, GroupArchivedMessage>> {
    const records = new Map<string, GroupArchivedMessage>();
    const bucket = this.env.SOCIAL_GROUP_BUCKET;
    if (!bucket) return records;
    for (const input of submissions) {
      if (input.method !== "unsend" || typeof input.channelId !== "string") continue;
      if (typeof input.seq !== "number") continue;
      const key = groupArchivedSegmentKeyOf(this.ctx.storage, input.channelId, input.seq);
      if (key === null) continue;
      const object = await bucket.get(key);
      if (object === null) continue;
      const segment = await decodeGroupArchiveSegment(new Uint8Array(await object.arrayBuffer()));
      const record = segment.find((item) => item.seq === input.seq);
      if (record !== undefined) records.set(`${input.channelId}:${input.seq}`, record);
    }
    return records;
  }

  /**
   * 一个合批窗口推给当前有连接的分片（每分片一次 RPC，按频道分组、保持定序）。
   * 分片丢了不影响落库：客户端按序号缺口或重连后 HTTP 补拉；编辑 / 表情 / 置顶丢了靠下次握手补齐。
   */
  private async deliverToShards(items: readonly FanoutItem[]): Promise<void> {
    const fanout = this.env.SOCIAL_GROUP_FANOUT;
    if (!fanout || items.length === 0) return;
    const channels = new Map<
      string,
      {
        audience: ChannelAudience;
        messages: GroupMessageView[];
        changes: GroupMessageView[];
        pins: readonly GroupPinView[] | null;
        lastSeq: number;
      }
    >();
    const revoked: {
      readonly userId: string;
      readonly reason: "banned" | "kicked" | "suspended";
    }[] = [];
    const notices: { readonly userId: string; readonly notice: GroupNoticeView }[] = [];
    let profile = false;
    let revokeVisitors = false;
    for (const item of items) {
      if (item.kind === "profile") {
        profile = true;
        continue;
      }
      if (item.kind === "revokeVisitors") {
        revokeVisitors = true;
        continue;
      }
      if (item.kind === "revoke") {
        revoked.push({ userId: item.userId, reason: item.reason });
        continue;
      }
      if (item.kind === "notice") {
        notices.push({ userId: item.userId, notice: item.notice });
        continue;
      }
      const channelId = item.kind === "pins" ? item.channelId : item.message.channelId;
      const current = channels.get(channelId) ?? {
        audience: item.audience,
        messages: [],
        changes: [],
        pins: null,
        lastSeq: 0,
      };
      if (item.kind === "message") {
        current.messages.push(item.message);
        current.lastSeq = Math.max(current.lastSeq, item.message.seq);
      } else if (item.kind === "change") {
        current.changes.push(item.message);
      } else {
        current.pins = item.pins;
      }
      channels.set(channelId, current);
    }
    const batch: GroupFanoutBatch = {
      ...(profile ? { profile: true } : {}),
      ...(revokeVisitors ? { revokeVisitors: true } : {}),
      revoked,
      notices,
      channels: await Promise.all(
        [...channels].map(async ([channelId, channel]) => ({
          channelId,
          ...channel,
          messages: await this.withSignedMedia(channel.messages),
          changes: await this.withSignedMedia(channel.changes),
        })),
      ),
    };
    const groupId = this.name();
    const now = Date.now();
    const shards = this.fanoutRoster.activeShards(now);
    // 冷启（部署 / 驱逐后）名册还空着：首个汇报节拍内保底推 0 号分片——绝大多数群只有它，
    // 不然安静群里的最后一条要等下一条消息暴露缺口才补得上。其它分片的漏推靠客户端按缺口补拉。
    if (now - this.startedAt < 3 * GROUP_FANOUT_REPORT_INTERVAL_MS && !shards.includes(0))
      shards.unshift(0);
    if (shards.length === 0) return;
    const outcomes = await Promise.all(
      shards.map(async (shard) => {
        try {
          await fanout.getByName(groupFanoutName(groupId, shard)).deliver(batch);
          return true;
        } catch (error) {
          console.error(
            JSON.stringify({ event: "group_fanout_failed", shard, message: String(error) }),
          );
          return false;
        }
      }),
    );
    const failed = outcomes.filter((ok) => !ok).length;
    this.fanoutStats = {
      rpcs: this.fanoutStats.rpcs + shards.length,
      batches: this.fanoutStats.batches + 1,
      messages: this.fanoutStats.messages + items.length,
      failedRpcs: this.fanoutStats.failedRpcs + failed,
    };
  }

  /**
   * 投递投影 outbox：成功删、失败退避；还有行就按最早的下次尝试时刻重挂闹钟。先排后干（ADR-0330 §2）：`runAlarm` 先挂兜底闹钟，
   * 各段各自抛错不连累别段，最后拨到最早的到期时刻。
   */
  override async alarm(): Promise<void> {
    const dueAt = Date.now();
    await runAlarm(this.ctx.storage, {
      fallbackMs: GROUP_ALARM_FALLBACK_MS,
      tasks: [
        {
          // 到期的摘要窗口搬进 outbox（与删窗口行同一事务）。
          name: "digest_flush",
          run: () => {
            flushDueGroupDigests(this.ctx.storage, dueAt);
            return Promise.resolve(null);
          },
        },
        {
          // 投影 / 提及 / 摘要三个 topic 同一张 outbox：成功删、失败退避、满次数置 dead。
          name: "outbox",
          run: async () => {
            await this.drainGroupOutbox();
            return null;
          },
        },
        {
          name: "archive",
          run: async () => {
            await this.processArchiveWork();
            return null;
          },
        },
        {
          name: "media",
          run: async () => {
            await this.processMediaWork(dueAt);
            return null;
          },
        },
        {
          // 保留期满：成员的收件箱移除都投递完了，才清空群 DO 存储（ADR-0280 §5，SIGLA-2300）。清空后无下一拍。
          name: "purge_or_next",
          run: async () => {
            if (groupPurgeReady(this.ctx.storage)) {
              await this.ctx.storage.deleteAll();
              // 存储清空后同一实例还要能回答「群不存在」：立刻把空 schema 建回来（不重新落任何数据）。
              migrateChannelSchema(this.ctx.storage, GROUP_SCHEMA_MIGRATIONS, () => new Date());
              return null;
            }
            const next = this.nextOutboxAt();
            return next === null ? null : Math.max(Date.now(), next);
          },
        },
      ],
    });
  }

  /** 各 topic 的 sink 读 `this.write*`：测试经 `runInDurableObject` 替换这些方法注入故障。 */
  private groupOutboxSinks(): SinkRegistry {
    const logFailure = (event: string) => (error: unknown) => {
      console.error(JSON.stringify({ event, message: String(error) }));
    };
    return {
      [GROUP_PROJECTION_TOPIC.name]: perEnvelopeSink<GroupProjection>(
        async (projection) =>
          projection.kind === "inboxMembership"
            ? this.writeInboxProjection(projection)
            : this.writeProjection(projection),
        logFailure("group_projection_failed"),
      ),
      [GROUP_MENTION_TOPIC.name]: perEnvelopeSink<GroupMentionPayload>(
        ({ recipientId, delivery }) => this.writeMention(recipientId, delivery),
        logFailure("group_mention_failed"),
      ),
      // 私密群 `all` 摘要（ADR-0281 §6，SIGLA-2307）：60 秒窗口到期后投给本人收件箱。
      [GROUP_DIGEST_TOPIC.name]: perEnvelopeSink<GroupDigestPayload>(
        ({ userId, delivery }) => this.writeDigest(userId, delivery),
        logFailure("group_digest_failed"),
      ),
    };
  }

  private async drainGroupOutbox(): Promise<void> {
    await drainOutbox({
      sql: this.ctx.storage.sql,
      sinks: this.groupOutboxSinks(),
      now: () => Date.now(),
      budget: GROUP_PROJECTION_WORK_PER_ALARM,
      maxAttemptsByTopic: SOCIAL_PROJECTION_MAX_ATTEMPTS,
      onDead: ({ topic, attempts, errorClass }) => {
        console.error(JSON.stringify({ event: "group_outbox_dead", topic, attempts, errorClass }));
      },
    });
  }

  /**
   * 图片对象回收（PRD §E）：过期未用的票据进删除 outbox，再删 outbox 里到期的 R2 对象（成功删行、失败退避）。
   * 桶没绑（本地未配）：没有对象可删，直接清 outbox。
   */
  private async processMediaWork(nowMs: number): Promise<void> {
    sweepExpiredGroupUploads(this.ctx.storage, nowMs);
    const bucket = this.env.SOCIAL_GROUP_BUCKET;
    for (const objectKey of dueGroupMediaDeletes(this.ctx.storage, nowMs)) {
      try {
        if (bucket) await bucket.delete(objectKey);
        ackGroupMediaDelete(this.ctx.storage, objectKey);
      } catch (error) {
        console.error(
          JSON.stringify({ event: "group_media_delete_failed", message: String(error) }),
        );
        failGroupMediaDelete(this.ctx.storage, objectKey, nowMs);
      }
    }
  }

  /**
   * 归档（ADR-0279 §6）：先封到期的段（记 sealing → 写 R2 → 同一事务改 sealed 并删热窗口行），再重写有抹除待落地的段
   *（读旧对象 → 抹除 → 写 `redactRev + 1` 的新对象 → 旧对象进删除 outbox）。一次闹钟各至多若干段，没做完的立即续挂。
   * 写 R2 失败：段留在 sealing / 待重写，隔一分钟再试。桶没绑（本地未配）= 不归档。
   */
  private async processArchiveWork(): Promise<void> {
    const bucket = this.env.SOCIAL_GROUP_BUCKET;
    if (!bucket || Date.now() < this.archiveRetryAt) return;
    try {
      for (let index = 0; index < GROUP_ARCHIVE_WORK_PER_ALARM; index += 1) {
        // 判据按（可拨快的）时钟，落库时刻按真实时间（outbox 由真实时间的闹钟投递）。
        const sealing = beginGroupArchiveSegment(this.ctx.storage, {
          nowMs: this.clock(),
          now: new Date().toISOString(),
        });
        if (sealing === null) break;
        await bucket.put(sealing.work.objectKey, await encodeGroupArchiveSegment(sealing.records), {
          httpMetadata: { contentType: "application/gzip" },
        });
        commitGroupArchiveSegment(this.ctx.storage, {
          channelId: sealing.work.channelId,
          firstSeq: sealing.work.firstSeq,
          lastSeq: sealing.work.lastSeq,
          now: new Date().toISOString(),
        });
      }
      for (let index = 0; index < GROUP_ARCHIVE_WORK_PER_ALARM; index += 1) {
        const job = nextGroupArchiveRewrite(this.ctx.storage);
        if (job === null) break;
        const object = await bucket.get(job.fromKey);
        if (object === null) throw new Error(`archive segment missing: ${job.fromKey}`);
        const records = await decodeGroupArchiveSegment(new Uint8Array(await object.arrayBuffer()));
        const redacted = redactGroupArchivedMessages(records, groupArchiveErasuresOf(job.erasures));
        if (!redacted.unchanged)
          await bucket.put(job.toKey, await encodeGroupArchiveSegment(redacted.records), {
            httpMetadata: { contentType: "application/gzip" },
          });
        const nowMs = Date.now();
        commitGroupArchiveRewrite(this.ctx.storage, {
          channelId: job.channelId,
          firstSeq: job.firstSeq,
          redactRev: job.redactRev,
          dirtyRev: job.dirtyRev,
          fromKey: job.fromKey,
          releasedObjectKeys: redacted.releasedObjectKeys,
          unchanged: redacted.unchanged,
          now: new Date(nowMs).toISOString(),
          nowMs,
        });
      }
    } catch (error) {
      console.error(JSON.stringify({ event: "group_archive_failed", message: String(error) }));
      this.archiveRetryAt = Date.now() + ARCHIVE_RETRY_MS;
    }
  }

  /** 归档侧下一次要醒来的时刻（桶没绑 = 不归档；刚失败过 = 不早于重试时刻）。 */
  private nextArchiveAt(): number | null {
    if (!this.env.SOCIAL_GROUP_BUCKET) return null;
    const next = nextGroupArchiveAt(this.ctx.storage, this.clock());
    if (next === null) return null;
    // 判据按（可拨快的）时钟算，闹钟按真实时间挂：换算成真实时刻。
    return Math.max(next - this.clock() + Date.now(), this.archiveRetryAt);
  }

  /** 归档闹钟：挂到最近一次到期，已挂的更早闹钟保留。 */
  private async scheduleArchiveWork(): Promise<void> {
    const next = this.nextArchiveAt();
    if (next === null) return;
    const at = Math.max(Date.now(), next);
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > at) await this.ctx.storage.setAlarm(at);
  }

  /**
   * 视图出口给图片补签名 URL（PRD §E）：只签公开群全体成员频道里 visible 的图；其余 `url` 留 null，
   * 客户端走会话读。同一小时窗口内同一张图签出的 URL 相同（缓存命中）。密钥缺失 = 全部走会话读。
   */
  private async withSignedMedia(
    messages: readonly GroupMessageView[],
  ): Promise<GroupMessageView[]> {
    const secret = this.env.SOCIAL_GROUP_TICKET_SECRET;
    const withImages = messages.filter((message) => message.attachments.length > 0);
    if (!secret || withImages.length === 0) return [...messages];
    const targets = groupMediaSigningTargets(
      this.ctx.storage,
      withImages.map((message) => message.id),
    );
    if (targets.length === 0) return [...messages];
    const groupId = this.name();
    const expiresAt = groupMediaUrlExpiry(Date.now());
    if (expiresAt !== this.signedUrlsExpiry || this.signedUrls.size > SIGNED_URL_CACHE_LIMIT) {
      this.signedUrls = new Map();
      this.signedUrlsExpiry = expiresAt;
    }
    const urls = new Map<string, string>();
    for (const target of targets) {
      const key = `${target.messageId}:${target.position}:${target.objectKey}`;
      let url = this.signedUrls.get(key);
      if (url === undefined) {
        const ref = groupMediaRefOf(groupId, target.objectKey);
        if (ref === null) continue;
        url = await signGroupMediaUrl(secret, {
          groupId,
          messageId: target.messageId,
          position: target.position,
          ref,
          expiresAt,
        });
        this.signedUrls.set(key, url);
      }
      urls.set(`${target.messageId}:${target.position}`, url);
    }
    return messages.map((message) =>
      message.attachments.length === 0
        ? message
        : {
            ...message,
            attachments: message.attachments.map((attachment) => ({
              ...attachment,
              url: urls.get(`${message.id}:${attachment.position}`) ?? null,
            })),
          },
    );
  }

  /** outbox（投影 / 提及 / 摘要）/ 摘要窗口 / 图片回收 / 归档里最早的下次工作时刻。 */
  private nextOutboxAt(): number | null {
    const times = [
      nextOutboxDueAt(this.ctx.storage.sql),
      nextGroupDigestAt(this.ctx.storage),
      nextGroupMediaWorkAt(this.ctx.storage),
      this.nextArchiveAt(),
    ].filter((at): at is number => at !== null);
    return times.length === 0 ? null : Math.min(...times);
  }

  /** outbox 有到期行就立即挂闹钟（已挂的更早闹钟保留；节流期内的消息不排投影，也就不挂）。 */
  private async scheduleProjection(): Promise<void> {
    // 只看 outbox（图片回收按自己的到期时刻挂，见 scheduleMediaWork）。
    if (nextOutboxDueAt(this.ctx.storage.sql) === null) return;
    const now = Date.now();
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > now) await this.ctx.storage.setAlarm(now);
  }

  /** 图片回收的闹钟：挂到最近一次到期（票据过期 / 待删对象），已挂的更早闹钟保留。 */
  private async scheduleMediaWork(): Promise<void> {
    const next = nextGroupMediaWorkAt(this.ctx.storage);
    if (next === null) return;
    const at = Math.max(Date.now(), next);
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > at) await this.ctx.storage.setAlarm(at);
  }

  /** 摘要的闹钟：挂到最早一条的到期时刻（60 秒窗口 / 失败重试）。 */
  private async scheduleDigestWork(): Promise<void> {
    const next = nextGroupDigestAt(this.ctx.storage);
    if (next === null) return;
    const at = Math.max(Date.now(), next);
    const current = await this.ctx.storage.getAlarm();
    if (current === null || current > at) await this.ctx.storage.setAlarm(at);
  }

  private name(): string {
    const name = this.ctx.id.name;
    if (name === undefined) throw new Error("social group durable object has no name");
    return name;
  }
}
