// 自建群公开 ↔ 私密切换（SIGLA-2329，handoff「私密转公开：待审申请自动批准、全部邀请链接作废，确认框写明」）。
// 跑在群 DO 的存储上、同一事务：改可见性 → 副作用 → 目录与每个成员收件箱副本一起刷新（可见性也在收件箱条目上）。
//  * 私密 → 公开：pending 入群申请逐条按「批准」入群（人数满 / 已被封禁的那几条改 rejected——公开群可以直接加入，
//    留 pending 没有意义）；全部未撤销的邀请链接作废；「需要审批」开关清零（公开群不审批）。
//  * 公开 → 私密：只改可见性，成员都留下；访客从此读不到、发现里消失（目录投影按可见性过滤）。
// 自动入群的人没有 Worker 算的信任档快照：按新成员档、未同意社区规则落行（fail closed），下次领票时刷新（ADR-0282 §3）。
import { canManageGroupSettings } from "../../../domain/group/management/groupManagement";
import type { GroupVisibility } from "../../../domain/social.types";
import type { ChannelStorage } from "../../../infrastructure/sqlite/sqlStorage";
import {
  admitGroupMemberInTransaction,
  groupMemberRole,
  projectGroupProfileChange,
  readGroupProfileRow,
} from "../groupAuthority";
import type { GroupOutcome } from "../groupOutcome";

export interface GroupVisibilityChange {
  readonly visibility: GroupVisibility;
  /** 本次自动批准入群的申请数（私密 → 公开）。 */
  readonly approvedRequests: number;
  /** 本次作废的邀请链接数（私密 → 公开）。 */
  readonly revokedInviteLinks: number;
}

export function setGroupVisibility(
  storage: ChannelStorage,
  input: {
    readonly actorId: string;
    readonly visibility: GroupVisibility;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupOutcome<GroupVisibilityChange> {
  return storage.transactionSync((): GroupOutcome<GroupVisibilityChange> => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return { ok: false, error: "GROUP_NOT_FOUND" };
    if (profile.archived_at !== null) return { ok: false, error: "GROUP_ARCHIVED" };
    // 自动群恒公开（ADR-0278 §2，库 CHECK 也守）。
    if (profile.origin !== "user") return { ok: false, error: "FORBIDDEN" };
    if (!canManageGroupSettings(groupMemberRole(storage, input.actorId)))
      return { ok: false, error: "FORBIDDEN" };
    if (profile.visibility === input.visibility)
      return {
        ok: true,
        value: { visibility: input.visibility, approvedRequests: 0, revokedInviteLinks: 0 },
      };
    let approvedRequests = 0;
    let revokedInviteLinks = 0;
    storage.sql.exec("UPDATE group_profile SET visibility = ? WHERE id = 1", input.visibility);
    if (input.visibility === "public") {
      storage.sql.exec("UPDATE group_profile SET approval_required = 0 WHERE id = 1");
      const pending = storage.sql
        .exec<{ request_id: string; user_id: string }>(
          "SELECT request_id, user_id FROM group_join_requests WHERE status = 'pending' ORDER BY created_at",
        )
        .toArray();
      for (const request of pending) {
        const admitted = admitGroupMemberInTransaction(storage, {
          userId: request.user_id,
          now: input.now,
          nowMs: input.nowMs,
        });
        storage.sql.exec(
          "UPDATE group_join_requests SET status = ?, decided_by = ?, decided_at = ? WHERE request_id = ?",
          admitted.ok ? "approved" : "rejected",
          input.actorId,
          input.now,
          request.request_id,
        );
        if (admitted.ok) approvedRequests += 1;
      }
      revokedInviteLinks = storage.sql
        .exec<{ token: string }>(
          "UPDATE group_invite_links SET revoked_at = ? WHERE revoked_at IS NULL RETURNING token",
          input.now,
        )
        .toArray().length;
    }
    projectGroupProfileChange(storage, input.nowMs);
    return {
      ok: true,
      value: { visibility: input.visibility, approvedRequests, revokedInviteLinks },
    };
  });
}

/** 私密群「需要审批」开关（admin 及以上；公开群 / 已归档 = BAD_REQUEST）。SIG-42 从群 DO 内联 SQL 搬来，DO 与内存 host 共用。 */
export function setGroupApprovalRequired(
  storage: ChannelStorage,
  input: { readonly actorId: string; readonly approvalRequired: boolean },
): GroupOutcome<{ readonly approvalRequired: boolean }> {
  return storage.transactionSync((): GroupOutcome<{ readonly approvalRequired: boolean }> => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return { ok: false, error: "GROUP_NOT_FOUND" };
    if (profile.visibility !== "private" || profile.archived_at !== null)
      return { ok: false, error: "BAD_REQUEST" };
    const role = groupMemberRole(storage, input.actorId);
    if (role !== "owner" && role !== "admin") return { ok: false, error: "FORBIDDEN" };
    storage.sql.exec(
      "UPDATE group_profile SET approval_required = ? WHERE id = 1",
      input.approvalRequired ? 1 : 0,
    );
    return { ok: true, value: { approvalRequired: input.approvalRequired } };
  });
}
