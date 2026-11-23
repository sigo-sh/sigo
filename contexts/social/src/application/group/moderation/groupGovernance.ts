// 群内处置用例（ADR-0278 §5 §8、ADR-0282 §4，SIGLA-2305）：删消息 / 标待审 / 解除 / 禁言 / 移出 / 封禁 / 解封 / 慢速。
// 全部跑在群 DO 的 SQLite 上：权限现场判（高一级才能处置低一级），审计与被处置者通知同一事务落库，
// 删消息复用 SIGLA-2294 / 2296 的抹除通路（热窗口软删 + 图片对象回收 + 已归档段重写）。
// 结果用联合类型：DO RPC 边界上自定义错误类会丢，只剩 message。
import {
  foldGroupHeldMessage,
  groupModerationDenial,
  groupTimeoutUntil,
  type GroupModerationActor,
  type GroupModerationDenial,
  type GroupModerationReason,
} from "../../../domain/group/groupModeration";
import { GROUP_SLOW_MODE_TIERS } from "../../../domain/group/groupSendRules";
import type { ChannelAudience } from "../../../domain/social.types";
import type {
  GroupMessageView,
  GroupNoticeView,
} from "../../../domain/value-objects/groupProtocol";
import type { ChannelStorage } from "../../../infrastructure/sqlite/sqlStorage";
import { groupMessageArchived } from "../groupArchive";
import { eraseGroupMessage, type GroupErasureOutcome } from "../groupArchiveErasure";
import { groupMemberRole, projectGroupMembership, readGroupProfileRow } from "../groupAuthority";
import { findGroupMessage } from "../groupMessages";
import { writeGroupGovernanceAudit, writeGroupMemberNotice } from "./groupGovernanceStore";

export type GroupGovernanceError =
  GroupModerationDenial | "GROUP_NOT_FOUND" | "MESSAGE_NOT_FOUND" | "CHANNEL_NOT_FOUND";

/** 处置 RPC 的身份入参：成员按 userId，运营按 operatorId（经运营账号时同时带 userId）。 */
export interface GroupModerationActorInput {
  readonly userId?: string;
  /** 运营台按人身份（ADR-0283 §3 §5）：给了就以运营身份处置任何群。 */
  readonly operatorId?: string;
  /** 运营动作经哪个面；省略 = 运营台。 */
  readonly via?: "console" | "persona";
}

/**
 * 处置者身份（群 DO 各处置 RPC 共用）：运营按入参，本群成员按当前角色现场判（不信票据快照）；
 * 不是成员也不是运营 = null（调用方回 `FORBIDDEN`）。
 */
export function groupModerationActorOf(
  storage: ChannelStorage,
  input: GroupModerationActorInput,
): GroupModerationActor | null {
  if (input.operatorId !== undefined)
    return {
      kind: "operator",
      userId:
        input.via === "persona" && input.userId !== undefined ? input.userId : input.operatorId,
      operatorId: input.operatorId,
      via: input.via ?? "console",
    };
  if (input.userId === undefined) return null;
  const role = groupMemberRole(storage, input.userId);
  return role === null ? null : { kind: "member", userId: input.userId, role };
}

export interface ModerateMessageInput {
  readonly actor: GroupModerationActor;
  readonly channelId: string;
  readonly seq: number;
  readonly action: "message_remove" | "message_hold" | "message_release";
  readonly reason: GroupModerationReason;
  readonly detail: string | null;
  readonly now: string;
}

export type ModerateMessageOutcome =
  | {
      readonly ok: true;
      /** 热窗口抹除的变化（要推给在线连接）；标待审 / 解除时是 null。 */
      readonly erasure: GroupErasureOutcome | null;
      /** 变更后的那条（已归档的抹除没有热窗口行 = null）。 */
      readonly message: GroupMessageView | null;
      readonly audience: ChannelAudience | null;
      readonly notice: GroupNoticeView | null;
    }
  | { readonly ok: false; readonly error: GroupGovernanceError };

function channelAudienceOf(storage: ChannelStorage, channelId: string): ChannelAudience | null {
  return (
    storage.sql
      .exec<{ audience: ChannelAudience }>(
        "SELECT audience FROM group_channels WHERE channel_id = ? AND deleted_at IS NULL",
        channelId,
      )
      .toArray()[0]?.audience ?? null
  );
}

/**
 * 删 / 标待审 / 解除一条群消息。删消息复用 `eraseGroupMessage`（作者撤回同一通路，图片对象回收与归档段重写都接好了）。
 * 审计在抹除前取快照（已归档且热窗口没有行时快照为 null）；通知只发给作者，且不通知自己处置自己。
 */
export function moderateGroupMessage(
  storage: ChannelStorage,
  input: ModerateMessageInput,
): ModerateMessageOutcome {
  if (readGroupProfileRow(storage) === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  if (channelAudienceOf(storage, input.channelId) === null)
    return { ok: false, error: "CHANNEL_NOT_FOUND" };
  if (!Number.isSafeInteger(input.seq) || input.seq < 1) return { ok: false, error: "BAD_REQUEST" };
  const message = findGroupMessage(storage, input.channelId, input.seq);
  const archived = groupMessageArchived(storage, input.channelId, input.seq);
  if (message === null && !archived) return { ok: false, error: "MESSAGE_NOT_FOUND" };
  if (input.action !== "message_remove" && archived)
    return { ok: false, error: "MESSAGE_ARCHIVED" };
  const targetUserId = message?.senderId ?? null;
  const targetRole = targetUserId === null ? null : groupMemberRole(storage, targetUserId);
  const denial = groupModerationDenial({
    action: input.action,
    actor: input.actor,
    // 自己的消息按作者权利处理（staff 也能删自己的）；不拿「高一级才能处置低一级」卡自己。
    targetRole: targetUserId === input.actor.userId ? null : targetRole,
  });
  if (denial !== null) return { ok: false, error: denial };
  const audience = channelAudienceOf(storage, input.channelId);
  const noticeKind =
    input.action === "message_remove"
      ? ("message_removed" as const)
      : input.action === "message_hold"
        ? ("message_held" as const)
        : null;
  const notice =
    noticeKind === null || targetUserId === null || targetUserId === input.actor.userId
      ? null
      : writeGroupMemberNotice(storage, {
          userId: targetUserId,
          kind: noticeKind,
          reason: input.reason,
          expiresAt: null,
          channelId: input.channelId,
          seq: input.seq,
          now: input.now,
        });
  writeGroupGovernanceAudit(storage, {
    action: input.action,
    actor: input.actor,
    targetUserId,
    channelId: input.channelId,
    seq: input.seq,
    messageId: message?.id ?? null,
    reason: input.reason,
    detail: input.detail,
    expiresAt: null,
    messageSnapshot: message,
    now: input.now,
  });
  if (input.action === "message_remove") {
    const erasure = eraseGroupMessage(storage, {
      channelId: input.channelId,
      seq: input.seq,
      now: input.now,
    });
    return {
      ok: true,
      erasure,
      message: message === null ? null : findGroupMessage(storage, input.channelId, input.seq),
      audience,
      notice,
    };
  }
  const held = input.action === "message_hold";
  storage.sql.exec(
    "UPDATE group_messages SET moderation = ?, held_at = ? WHERE channel_id = ? AND seq = ?",
    held ? "held" : "visible",
    held ? input.now : null,
    input.channelId,
    input.seq,
  );
  return {
    ok: true,
    erasure: null,
    message: findGroupMessage(storage, input.channelId, input.seq),
    audience,
    notice,
  };
}

export interface ModerateMemberInput {
  readonly actor: GroupModerationActor;
  readonly targetUserId: string;
  readonly action:
    "member_timeout" | "member_untimeout" | "member_kick" | "member_ban" | "member_unban";
  readonly reason: GroupModerationReason;
  readonly detail: string | null;
  readonly durationSeconds?: number;
  readonly now: string;
  readonly nowMs: number;
}

export type ModerateMemberOutcome =
  | {
      readonly ok: true;
      /** 在线连接要按它关闭 / 降级（分片按 userId 断）。 */
      readonly revoked: "banned" | "kicked" | null;
      readonly notice: GroupNoticeView | null;
    }
  | { readonly ok: false; readonly error: GroupGovernanceError };

/**
 * 禁言 / 解除禁言 / 移出 / 封禁 / 解封（ADR-0278 §8，ADR-0282 §4；解除禁言 SIGLA-2334）。封禁与移出都会删成员行并清投影；
 * 封禁额外写 `group_bans`（领票与群页读路径据此拒绝）。禁言只写到期时刻（仍可读）。
 */
export function moderateGroupMember(
  storage: ChannelStorage,
  input: ModerateMemberInput,
): ModerateMemberOutcome {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  const targetRole = groupMemberRole(storage, input.targetUserId);
  if (input.action !== "member_unban" && targetRole === null)
    return { ok: false, error: "FORBIDDEN" };
  const durationSeconds =
    input.action === "member_timeout" ? (input.durationSeconds ?? 0) : undefined;
  const denial = groupModerationDenial({
    action: input.action,
    actor: input.actor,
    targetRole,
    targetUserId: input.targetUserId,
    ...(durationSeconds === undefined ? {} : { durationSeconds }),
  });
  if (denial !== null) return { ok: false, error: denial };
  const expiresAt =
    input.action === "member_timeout" && durationSeconds !== undefined
      ? groupTimeoutUntil(input.nowMs, durationSeconds)
      : null;
  // 解除禁言幂等：本就没在禁言（已到期 / 已被解除）直接成功，不写审计。
  if (
    input.action === "member_untimeout" &&
    !groupMemberTimedOut(storage, input.targetUserId, input.nowMs)
  )
    return { ok: true, revoked: null, notice: null };
  const notice =
    input.action === "member_unban" ||
    input.action === "member_untimeout" ||
    input.actor.userId === input.targetUserId
      ? null
      : writeGroupMemberNotice(storage, {
          userId: input.targetUserId,
          kind:
            input.action === "member_timeout"
              ? "timeout"
              : input.action === "member_kick"
                ? "kick"
                : "ban",
          reason: input.reason,
          expiresAt,
          appealable: true,
          now: input.now,
        });
  writeGroupGovernanceAudit(storage, {
    action: input.action,
    actor: input.actor,
    targetUserId: input.targetUserId,
    channelId: null,
    seq: null,
    messageId: null,
    reason: input.reason,
    detail: input.detail,
    expiresAt,
    messageSnapshot: null,
    now: input.now,
  });
  if (input.action === "member_timeout") {
    storage.sql.exec(
      "UPDATE group_members SET timed_out_until = ? WHERE user_id = ?",
      expiresAt,
      input.targetUserId,
    );
    projectGroupMembership(storage, input.targetUserId, input.nowMs);
    return { ok: true, revoked: null, notice };
  }
  if (input.action === "member_untimeout") {
    storage.sql.exec(
      "UPDATE group_members SET timed_out_until = NULL WHERE user_id = ?",
      input.targetUserId,
    );
    projectGroupMembership(storage, input.targetUserId, input.nowMs);
    return { ok: true, revoked: null, notice: null };
  }
  if (input.action === "member_unban") {
    storage.sql.exec("DELETE FROM group_bans WHERE user_id = ?", input.targetUserId);
    return { ok: true, revoked: null, notice };
  }
  const removed =
    targetRole === null
      ? 0
      : storage.sql
          .exec<{ user_id: string }>(
            "DELETE FROM group_members WHERE user_id = ? RETURNING user_id",
            input.targetUserId,
          )
          .toArray().length;
  if (input.action === "member_ban")
    storage.sql.exec(
      `INSERT INTO group_bans (user_id, banned_at, reason, banned_by, reason_code)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET banned_at = excluded.banned_at,
         reason = excluded.reason, banned_by = excluded.banned_by, reason_code = excluded.reason_code`,
      input.targetUserId,
      input.now,
      input.detail ?? input.reason,
      input.actor.userId,
      input.reason,
    );
  if (removed > 0) {
    storage.sql.exec("DELETE FROM group_all_subscribers WHERE user_id = ?", input.targetUserId);
    storage.sql.exec("UPDATE group_profile SET member_count = member_count - 1");
    projectGroupMembership(storage, input.targetUserId, input.nowMs);
  }
  return {
    ok: true,
    revoked: input.action === "member_ban" ? "banned" : "kicked",
    notice,
  };
}

function groupMemberTimedOut(storage: ChannelStorage, userId: string, nowMs: number): boolean {
  const until = storage.sql
    .exec<{ timed_out_until: string | null }>(
      "SELECT timed_out_until FROM group_members WHERE user_id = ?",
      userId,
    )
    .toArray()[0]?.timed_out_until;
  return until !== undefined && until !== null && Date.parse(until) > nowMs;
}

export interface SetGroupSlowModeInput {
  readonly actor: GroupModerationActor;
  readonly channelId: string;
  readonly seconds: number;
  readonly reason: GroupModerationReason;
  readonly detail: string | null;
  readonly now: string;
}

export type SetGroupSlowModeOutcome =
  | { readonly ok: true; readonly seconds: number }
  | { readonly ok: false; readonly error: GroupGovernanceError };

/** 开 / 关频道慢速模式（moderator 及以上；档位照 ADR-0282 §2 R4）。 */
export function setGroupSlowMode(
  storage: ChannelStorage,
  input: SetGroupSlowModeInput,
): SetGroupSlowModeOutcome {
  if (readGroupProfileRow(storage) === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  if (channelAudienceOf(storage, input.channelId) === null)
    return { ok: false, error: "CHANNEL_NOT_FOUND" };
  const denial = groupModerationDenial({ action: "slow_mode", actor: input.actor });
  if (denial !== null) return { ok: false, error: denial };
  if (!(GROUP_SLOW_MODE_TIERS as readonly number[]).includes(input.seconds))
    return { ok: false, error: "BAD_REQUEST" };
  storage.sql.exec(
    "UPDATE group_channels SET slow_mode_seconds = ? WHERE channel_id = ?",
    input.seconds,
    input.channelId,
  );
  writeGroupGovernanceAudit(storage, {
    action: "slow_mode",
    actor: input.actor,
    targetUserId: null,
    channelId: input.channelId,
    seq: null,
    messageId: null,
    reason: input.reason,
    detail: input.detail,
    expiresAt: null,
    messageSnapshot: null,
    now: input.now,
  });
  return { ok: true, seconds: input.seconds };
}

/**
 * AutoMod 自动禁言（ADR-0282 §2）：以系统身份写治理审计 + 给被禁言者通知。
 * 发送路径在 `noteGroupSendDenied` 落完 `timed_out_until` 后调用，返回值供群 DO 实时推送。
 */
export function recordAutoModTimeout(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly untilMs: number;
    readonly reasonCode: string;
    readonly now: string;
  },
): GroupNoticeView {
  const expiresAt = new Date(input.untilMs).toISOString();
  writeGroupGovernanceAudit(storage, {
    action: "member_timeout",
    actor: { kind: "system", userId: "automod" },
    targetUserId: input.userId,
    channelId: null,
    seq: null,
    messageId: null,
    reason: "automod",
    detail: input.reasonCode,
    expiresAt,
    messageSnapshot: null,
    now: input.now,
  });
  return writeGroupMemberNotice(storage, {
    userId: input.userId,
    kind: "timeout",
    reason: "automod",
    expiresAt,
    now: input.now,
  });
}

/**
 * 社交撤权在群内生效（ADR-0282 §8）：更新成员行镜像、写通知，并让群 DO 按 userId 关 / 降级在线连接。
 * 不是成员也写通知（他可能仍能看到公开群）；返回是否真的是成员。
 */
export function applyGroupSocialSuspension(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly suspended: boolean;
    /** 撤权到期时刻（SIGLA-2345）；省略 / null = 无期限。 */
    readonly until?: string | null;
    readonly noticeId?: string;
    readonly now: string;
  },
): { readonly member: boolean; readonly notice: GroupNoticeView | null } {
  const member = groupMemberRole(storage, input.userId) !== null;
  const until = input.suspended ? (input.until ?? null) : null;
  if (member)
    storage.sql.exec(
      "UPDATE group_members SET social_suspended = ?, social_suspended_until = ? WHERE user_id = ?",
      input.suspended ? 1 : 0,
      until,
      input.userId,
    );
  const notice = input.suspended
    ? writeGroupMemberNotice(storage, {
        userId: input.userId,
        kind: "social_suspended",
        reason: "social_suspension",
        expiresAt: until,
        ...(input.noticeId === undefined ? {} : { noticeId: input.noticeId }),
        now: input.now,
      })
    : null;
  return { member, notice };
}

/** 读路径的 held 折叠（历史 / 分片帧共用；当前只看消息本身）。 */
export function foldHeldForViewer(
  messages: readonly GroupMessageView[],
  viewerId: string | null,
): GroupMessageView[] {
  return messages.map((message) => foldGroupHeldMessage(message, viewerId));
}
