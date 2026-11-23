// 私密群进群用例（ADR-0278 §7，SIGLA-2307）——跑在群 DO 的存储上，全部是同步函数：
// 邀请链接的创建 / 撤销 / 落地、需要审批时的入群申请、aggregate 上的审批，以及成员发出的群邀请与接受 / 拒绝。
// 权限一律现场读成员行：admin 及以上管链接，moderator 及以上审批，任何成员都能发群邀请（受对方策略约束，策略在 Worker 判）。
import { newUlid } from "@sigla/shared-kernel";

import { groupIconPath } from "../../../domain/group/groupIdentity";
import { GROUP_INVITE_TTL_MS, groupInviteLinkRejection } from "../../../domain/group/groupInvites";
import { isGroupStaff } from "../../../domain/group/groupRoles";
import type { GroupRole } from "../../../domain/social.types";
import {
  GROUP_INVITATION_TTL_MS,
  type GroupHttpError,
  type GroupInvitationPrecheckReason,
  type GroupInvitationView,
  type GroupInviteJoinResponse,
  type GroupInviteLinkView,
  type GroupInvitePreview,
  type GroupJoinRequestView,
} from "../../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../../infrastructure/sqlite/sqlStorage";
import {
  admitGroupMemberInTransaction,
  readGroupProfileRow,
  type GroupMemberSnapshotInput,
} from "../groupAuthority";
import { fail, ok, type GroupOutcome } from "../groupOutcome";
import { enqueueGroupProjection } from "../groupProjectionOutbox";

interface InviteLinkRow extends SqlRow {
  readonly token: string;
  readonly created_by: string;
  readonly created_at: string;
  readonly expires_at: string | null;
  readonly max_uses: number | null;
  readonly uses: number;
  readonly revoked_at: string | null;
}

interface JoinRequestRow extends SqlRow {
  readonly request_id: string;
  readonly user_id: string;
  readonly created_at: string;
  readonly status: GroupJoinRequestView["status"];
}

interface InvitationRow extends SqlRow {
  readonly invitation_id: string;
  readonly inviter_id: string;
  readonly invitee_id: string;
  readonly status: GroupInvitationView["status"];
  readonly created_at: string;
  readonly expires_at: string | null;
}

function linkViewOf(row: InviteLinkRow, nowMs: number): GroupInviteLinkView {
  const rejection = groupInviteLinkRejection(
    {
      exists: true,
      revokedAt: row.revoked_at,
      expiresAt: row.expires_at,
      uses: row.uses,
      maxUses: row.max_uses,
    },
    nowMs,
  );
  return {
    token: row.token,
    createdBy: row.created_by,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    maxUses: row.max_uses,
    uses: row.uses,
    revokedAt: row.revoked_at,
    active: rejection === null,
  };
}

function invitationViewOf(row: InvitationRow): GroupInvitationView {
  return {
    invitationId: row.invitation_id,
    inviterId: row.inviter_id,
    inviteeId: row.invitee_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    status: row.status,
  };
}

function roleOf(storage: ChannelStorage, userId: string): GroupRole | null {
  const [row] = storage.sql
    .exec<{ role: GroupRole }>("SELECT role FROM group_members WHERE user_id = ?", userId)
    .toArray();
  return row?.role ?? null;
}

/** 管理邀请链接：owner / admin（ADR-0278 §5）。 */
function canManageInvites(role: GroupRole | null): boolean {
  return role === "owner" || role === "admin";
}

/**
 * 建一条邀请链接（ADR-0278 §7）：admin 及以上；只有私密群有意义。过期档与次数档由调用方校验。
 * 公开群回 BAD_REQUEST（公开群直接加入，不提供链接）。
 */
export function createGroupInviteLink(
  storage: ChannelStorage,
  input: {
    readonly actorId: string;
    readonly ttl: "1d" | "7d" | "30d" | "never";
    readonly maxUses: number | null;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupOutcome<GroupInviteLinkView> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    if (!canManageInvites(roleOf(storage, input.actorId))) return fail("FORBIDDEN");
    if (profile.visibility !== "private" || profile.archived_at !== null)
      return fail("BAD_REQUEST");
    const token = newUlid();
    const expiresAt =
      input.ttl === "never"
        ? null
        : new Date(input.nowMs + GROUP_INVITE_TTL_MS[input.ttl]).toISOString();
    storage.sql.exec(
      `INSERT INTO group_invite_links (token, created_by, created_at, expires_at, max_uses, uses, revoked_at)
       VALUES (?, ?, ?, ?, ?, 0, NULL)`,
      token,
      input.actorId,
      input.now,
      expiresAt,
      input.maxUses,
    );
    // 邀请 token → 群 ID 的全局索引写回 D1（Worker 拿到链接要知道去问哪个群 DO）。
    enqueueGroupProjection(
      storage,
      { kind: "inviteIndex", token, groupId: profile.group_id, version: 1 },
      input.nowMs,
    );
    const [row] = storage.sql
      .exec<InviteLinkRow>("SELECT * FROM group_invite_links WHERE token = ?", token)
      .toArray();
    if (row === undefined) return fail("GROUP_NOT_FOUND");
    return ok(linkViewOf(row, input.nowMs));
  });
}

/** 撤销一条邀请链接（admin 及以上，幂等）：已撤销再撤销仍回原样。 */
export function revokeGroupInviteLink(
  storage: ChannelStorage,
  input: {
    readonly actorId: string;
    readonly token: string;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupOutcome<GroupInviteLinkView> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    if (!canManageInvites(roleOf(storage, input.actorId))) return fail("FORBIDDEN");
    const [row] = storage.sql
      .exec<InviteLinkRow>("SELECT * FROM group_invite_links WHERE token = ?", input.token)
      .toArray();
    if (row === undefined) return fail("INVITE_NOT_FOUND");
    storage.sql.exec(
      "UPDATE group_invite_links SET revoked_at = COALESCE(revoked_at, ?) WHERE token = ?",
      input.now,
      input.token,
    );
    const [updated] = storage.sql
      .exec<InviteLinkRow>("SELECT * FROM group_invite_links WHERE token = ?", input.token)
      .toArray();
    return updated === undefined ? fail("INVITE_NOT_FOUND") : ok(linkViewOf(updated, input.nowMs));
  });
}

/** 管理面板的链接列表（admin 及以上，新 → 旧）。 */
export function groupInviteLinksOf(
  storage: ChannelStorage,
  input: { readonly actorId: string; readonly nowMs: number; readonly limit?: number },
): GroupOutcome<readonly GroupInviteLinkView[]> {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return fail("GROUP_NOT_FOUND");
  if (!canManageInvites(roleOf(storage, input.actorId))) return fail("FORBIDDEN");
  return ok(
    storage.sql
      .exec<InviteLinkRow>(
        "SELECT * FROM group_invite_links ORDER BY created_at DESC LIMIT ?",
        Math.min(Math.max(input.limit ?? 50, 1), 100),
      )
      .toArray()
      .map((row) => linkViewOf(row, input.nowMs)),
  );
}

/** 邀请链接落地页的公开预览：不泄露非成员看不到的频道 / 成员，只给群名、人数与是否要审批。 */
export function groupInvitePreview(
  storage: ChannelStorage,
  input: { readonly token: string; readonly nowMs: number },
): GroupInvitePreview | null {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return null;
  const [row] = storage.sql
    .exec<InviteLinkRow>("SELECT * FROM group_invite_links WHERE token = ?", input.token)
    .toArray();
  const rejection =
    row === undefined
      ? "INVITE_NOT_FOUND"
      : groupInviteLinkRejection(
          {
            exists: true,
            revokedAt: row.revoked_at,
            expiresAt: row.expires_at,
            uses: row.uses,
            maxUses: row.max_uses,
          },
          input.nowMs,
        );
  const base = {
    groupId: profile.group_id,
    name: profile.name,
    visibility: profile.visibility,
    memberCount: profile.member_count,
    approvalRequired: profile.approval_required === 1,
  };
  return rejection === null
    ? { ...base, valid: true }
    : { ...base, valid: false, error: rejection };
}

/**
 * 经邀请链接进群（ADR-0278 §7）：已撤销 / 过期 / 用完 → 拒；群开了审批 → 生成（或复用）入群申请；
 * 否则直接入群并记一次使用。已加入的成员幂等回 joined。
 */
export function joinGroupViaInvite(
  storage: ChannelStorage,
  input: {
    readonly token: string;
    readonly userId: string;
    readonly now: string;
    readonly nowMs: number;
    readonly snapshot?: GroupMemberSnapshotInput;
  },
): GroupOutcome<GroupInviteJoinResponse> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    const [link] = storage.sql
      .exec<InviteLinkRow>("SELECT * FROM group_invite_links WHERE token = ?", input.token)
      .toArray();
    if (link === undefined) return fail("INVITE_NOT_FOUND");
    const rejection = groupInviteLinkRejection(
      {
        exists: true,
        revokedAt: link.revoked_at,
        expiresAt: link.expires_at,
        uses: link.uses,
        maxUses: link.max_uses,
      },
      input.nowMs,
    );
    if (rejection !== null) return fail(rejection);
    const existing = roleOf(storage, input.userId);
    if (existing !== null) return ok({ status: "joined", role: existing });
    if (profile.approval_required === 1) {
      const [pending] = storage.sql
        .exec<JoinRequestRow>(
          "SELECT request_id, user_id, created_at, status FROM group_join_requests WHERE user_id = ? AND status = 'pending'",
          input.userId,
        )
        .toArray();
      if (pending !== undefined) return ok({ status: "requested", requestId: pending.request_id });
      const requestId = newUlid();
      storage.sql.exec(
        `INSERT INTO group_join_requests (request_id, user_id, link_token, status, created_at, decided_by, decided_at)
         VALUES (?, ?, ?, 'pending', ?, NULL, NULL)`,
        requestId,
        input.userId,
        input.token,
        input.now,
      );
      return ok({ status: "requested", requestId });
    }
    const admitted = admitGroupMemberInTransaction(storage, input);
    if (!admitted.ok) return admitted;
    storage.sql.exec("UPDATE group_invite_links SET uses = uses + 1 WHERE token = ?", input.token);
    return ok({ status: "joined", role: admitted.value.role });
  });
}

/** 管理面板的待审批申请（moderator 及以上；只列 pending，新 → 旧）。 */
export function groupJoinRequestsOf(
  storage: ChannelStorage,
  input: { readonly actorId: string; readonly limit?: number },
): GroupOutcome<readonly GroupJoinRequestView[]> {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return fail("GROUP_NOT_FOUND");
  const role = roleOf(storage, input.actorId);
  if (role === null || !isGroupStaff(role)) return fail("FORBIDDEN");
  return ok(
    storage.sql
      .exec<JoinRequestRow & { link_created_by: string | null }>(
        `SELECT r.request_id, r.user_id, r.created_at, r.status, l.created_by AS link_created_by
         FROM group_join_requests r LEFT JOIN group_invite_links l ON l.token = r.link_token
         WHERE r.status = 'pending' ORDER BY r.created_at DESC LIMIT ?`,
        Math.min(Math.max(input.limit ?? 100, 1), 200),
      )
      .toArray()
      .map((row) => ({
        requestId: row.request_id,
        userId: row.user_id,
        createdAt: row.created_at,
        status: row.status,
        linkCreatedBy: row.link_created_by,
      })),
  );
}

/**
 * 审批 / 拒绝入群申请（moderator 及以上，ADR-0278 §5）：通过即入群并记一次链接使用；
 * 人数满 / 被封禁 → 申请留 pending 并回 GROUP_FULL / BANNED（moderator 可先腾位置）。
 */
export function decideGroupJoinRequest(
  storage: ChannelStorage,
  input: {
    readonly actorId: string;
    readonly requestId: string;
    readonly action: "approve" | "reject";
    readonly now: string;
    readonly nowMs: number;
    readonly snapshot?: GroupMemberSnapshotInput;
  },
): GroupOutcome<{ readonly request: GroupJoinRequestView; readonly joined: boolean }> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    const actorRole = roleOf(storage, input.actorId);
    if (actorRole === null || !isGroupStaff(actorRole)) return fail("FORBIDDEN");
    const [row] = storage.sql
      .exec<JoinRequestRow>(
        "SELECT request_id, user_id, created_at, status FROM group_join_requests WHERE request_id = ?",
        input.requestId,
      )
      .toArray();
    if (row === undefined || row.status !== "pending") return fail("JOIN_REQUEST_NOT_FOUND");
    if (input.action === "reject") {
      storage.sql.exec(
        "UPDATE group_join_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE request_id = ?",
        input.actorId,
        input.now,
        input.requestId,
      );
      return ok({
        request: {
          requestId: row.request_id,
          userId: row.user_id,
          createdAt: row.created_at,
          status: "rejected",
        },
        joined: false,
      });
    }
    const admitted = admitGroupMemberInTransaction(storage, {
      userId: row.user_id,
      now: input.now,
      nowMs: input.nowMs,
      ...(input.snapshot === undefined ? {} : { snapshot: input.snapshot }),
    });
    if (!admitted.ok) return admitted;
    // 同一用户在这个群里的其它 pending 申请一并清掉（换链接重复申请）。
    storage.sql.exec(
      "UPDATE group_join_requests SET status = 'approved', decided_by = ?, decided_at = ? WHERE request_id = ?",
      input.actorId,
      input.now,
      input.requestId,
    );
    storage.sql.exec(
      `UPDATE group_invite_links SET uses = uses + 1 WHERE token = (
         SELECT link_token FROM group_join_requests WHERE request_id = ?
       )`,
      input.requestId,
    );
    return ok({
      request: {
        requestId: row.request_id,
        userId: row.user_id,
        createdAt: row.created_at,
        status: "approved",
      },
      joined: admitted.value.joined,
    });
  });
}

/**
 * 邀请指定用户前的群内预检（SIGLA-2329）：与 `inviteGroupMember` 同口径，但只读、不落状态。
 * 对方的群邀请策略由 Worker 另判（这里不知道关注关系）。
 */
export function groupInvitationPrecheck(
  storage: ChannelStorage,
  input: { readonly actorId: string; readonly inviteeId: string },
): GroupInvitationPrecheckReason | null {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return "GROUP_NOT_FOUND";
  // 非成员：私密群与「不存在」同答（不泄露存在性）。
  if (roleOf(storage, input.actorId) === null)
    return profile.visibility === "private" ? "GROUP_NOT_FOUND" : "FORBIDDEN";
  if (profile.origin !== "user" || profile.archived_at !== null) return "BAD_REQUEST";
  if (input.inviteeId === input.actorId) return "BAD_REQUEST";
  if (roleOf(storage, input.inviteeId) !== null) return "ALREADY_MEMBER";
  if (
    storage.sql.exec("SELECT 1 FROM group_bans WHERE user_id = ?", input.inviteeId).toArray()
      .length > 0
  )
    return "BANNED";
  if (
    storage.sql
      .exec(
        "SELECT 1 FROM group_invitations WHERE invitee_id = ? AND status = 'pending'",
        input.inviteeId,
      )
      .toArray().length > 0
  )
    return "INVITATION_PENDING";
  return null;
}

export interface GroupInvitationDelivery {
  readonly view: GroupInvitationView;
  readonly name: string;
  readonly visibility: "public" | "private";
  /** 群资料快照（SIGLA-2329）：写进被邀请人收件箱的邀请行。 */
  readonly iconUrl: string | null;
  readonly memberCount: number;
}

/**
 * 成员向指定用户发群邀请（ADR-0278 §7）：任何成员可发；自动群 / outcome 群不发邀请；已在群里 / 已有一条
 * pending 邀请 → 幂等回同一条。对方的「群邀请策略」在 Worker 判过才进来；这里只兜群内状态。
 */
export function inviteGroupMember(
  storage: ChannelStorage,
  input: {
    readonly actorId: string;
    readonly inviteeId: string;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupOutcome<GroupInvitationDelivery> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    const actorRole = roleOf(storage, input.actorId);
    if (actorRole === null) return fail("FORBIDDEN");
    if (profile.origin !== "user" || profile.archived_at !== null) return fail("BAD_REQUEST");
    if (input.inviteeId === input.actorId) return fail("BAD_REQUEST");
    const inviteeRole = roleOf(storage, input.inviteeId);
    if (inviteeRole !== null) return fail("BAD_REQUEST");
    const [pending] = storage.sql
      .exec<InvitationRow>(
        "SELECT invitation_id, inviter_id, invitee_id, status, created_at, expires_at FROM group_invitations WHERE invitee_id = ? AND status = 'pending'",
        input.inviteeId,
      )
      .toArray();
    if (pending !== undefined)
      return ok({
        view: invitationViewOf(pending),
        name: profile.name,
        visibility: profile.visibility,
        iconUrl: groupIconPath(profile.group_id, profile.icon_id ?? null),
        memberCount: profile.member_count,
      });
    const invitationId = newUlid();
    const expiresAt = new Date(input.nowMs + GROUP_INVITATION_TTL_MS).toISOString();
    storage.sql.exec(
      `INSERT INTO group_invitations (invitation_id, inviter_id, invitee_id, status, created_at, expires_at, decided_at)
       VALUES (?, ?, ?, 'pending', ?, ?, NULL)`,
      invitationId,
      input.actorId,
      input.inviteeId,
      input.now,
      expiresAt,
    );
    const [row] = storage.sql
      .exec<InvitationRow>(
        "SELECT invitation_id, inviter_id, invitee_id, status, created_at, expires_at FROM group_invitations WHERE invitation_id = ?",
        invitationId,
      )
      .toArray();
    if (row === undefined) return fail("INVITATION_NOT_FOUND");
    return ok({
      view: invitationViewOf(row),
      name: profile.name,
      visibility: profile.visibility,
      iconUrl: groupIconPath(profile.group_id, profile.icon_id ?? null),
      memberCount: profile.member_count,
    });
  });
}

/** 接受 / 拒绝群邀请（只有被邀请人；过期 = 不可再接受）。 */
export function respondGroupInvitation(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly invitationId: string;
    readonly accept: boolean;
    readonly now: string;
    readonly nowMs: number;
    readonly snapshot?: GroupMemberSnapshotInput;
  },
): GroupOutcome<{ readonly joined: boolean; readonly invitation: GroupInvitationView }> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    const [row] = storage.sql
      .exec<InvitationRow>(
        "SELECT invitation_id, inviter_id, invitee_id, status, created_at, expires_at FROM group_invitations WHERE invitation_id = ? AND invitee_id = ?",
        input.invitationId,
        input.userId,
      )
      .toArray();
    if (row === undefined || row.status !== "pending") return fail("INVITATION_NOT_FOUND");
    if (row.expires_at !== null && row.expires_at <= input.now) {
      storage.sql.exec(
        "UPDATE group_invitations SET status = 'revoked', decided_at = ? WHERE invitation_id = ?",
        input.now,
        input.invitationId,
      );
      return fail("INVITATION_NOT_FOUND");
    }
    if (!input.accept) {
      storage.sql.exec(
        "UPDATE group_invitations SET status = 'declined', decided_at = ? WHERE invitation_id = ?",
        input.now,
        input.invitationId,
      );
      return ok({
        joined: false,
        invitation: { ...invitationViewOf(row), status: "declined" },
      });
    }
    const admitted = admitGroupMemberInTransaction(storage, {
      userId: input.userId,
      now: input.now,
      nowMs: input.nowMs,
      ...(input.snapshot === undefined ? {} : { snapshot: input.snapshot }),
    });
    if (!admitted.ok) return admitted;
    storage.sql.exec(
      "UPDATE group_invitations SET status = 'accepted', decided_at = ? WHERE invitation_id = ?",
      input.now,
      input.invitationId,
    );
    // 同一用户在该群的 pending 入群申请不再需要（邀请接受已经是明确同意）。
    storage.sql.exec(
      "UPDATE group_join_requests SET status = 'approved', decided_at = ? WHERE user_id = ? AND status = 'pending'",
      input.now,
      input.userId,
    );
    return ok({
      joined: admitted.value.joined,
      invitation: { ...invitationViewOf(row), status: "accepted" },
    });
  });
}

/** 群邀请此刻是否还有效（列表投影回查 / 测试用）。 */
export function groupInvitationOf(
  storage: ChannelStorage,
  invitationId: string,
  nowMs: number,
): GroupInvitationView | null {
  const [row] = storage.sql
    .exec<InvitationRow>(
      "SELECT invitation_id, inviter_id, invitee_id, status, created_at, expires_at FROM group_invitations WHERE invitation_id = ?",
      invitationId,
    )
    .toArray();
  if (row === undefined) return null;
  if (
    row.status === "pending" &&
    row.expires_at !== null &&
    row.expires_at <= new Date(nowMs).toISOString()
  )
    return null;
  return invitationViewOf(row);
}

/** 供群 DO 判「是不是 staff」：审批入群申请用（moderator 及以上）。 */
export function groupStaffRoleOf(storage: ChannelStorage, userId: string): GroupRole | null {
  const role = roleOf(storage, userId);
  return role !== null && isGroupStaff(role) ? role : null;
}
