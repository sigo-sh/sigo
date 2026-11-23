// 运营台的群标识与取缔（ADR-0278 §2 §9、ADR-0282 §7、ADR-0283 §5 §7，SIGLA-2313）。
// 动作跑在群 DO 的 SQLite 上（群资料的唯一权威），审计写群治理审计（ADR-0283 §7「群标识、取缔 → 群 DO 治理审计」）。
// 取缔复用归档通路：归档群一律只读（`postGroupMessage` / 消息动作都拒 `GROUP_ARCHIVED`），目录与搜索只读
// `archived_at IS NULL` 的群，自建群归档满 30 天由保留期作业删除。`banned_at` 只用来区分「被取缔」与「owner 解散」，
// 让撤销取缔只恢复被取缔的群。只有自建群可取缔（ADR-0283 §5）。
import {
  autoGroupOverriddenFieldIds,
  parseAutoGroupOverrides,
} from "../../../domain/group/autoGroupTemplate";
import type {
  GroupModerationActor,
  GroupModerationReason,
} from "../../../domain/group/groupModeration";
import {
  applyGroupOpsFlags,
  GROUP_OPS_FLAGS,
  type GroupOpsFlagPatch,
  type GroupOpsFlagState,
  type GroupOpsState,
} from "../../../domain/group/moderation/groupOps";
import type { GroupOrigin, GroupRole, GroupVisibility } from "../../../domain/social.types";
import type { ChannelStorage } from "../../../infrastructure/sqlite/sqlStorage";
import {
  projectGroupDirectory,
  projectGroupLifecycle,
  readGroupChannels,
  readGroupProfileRow,
} from "../groupAuthority";
import { isOfficialGroupProfile } from "./groupConfig";
import {
  GROUP_AUDIT_SNAPSHOT_MAX,
  readGroupGovernanceAudit,
  withoutMessageSnapshot,
  writeGroupGovernanceAudit,
  type GroupGovernanceAuditView,
  type GroupOpsAuditView,
} from "./groupGovernanceStore";

export type GroupOpsErrorCode =
  "FORBIDDEN" | "GROUP_NOT_FOUND" | "BAD_REQUEST" | "FLAG_CONFLICT" | "NOT_USER_GROUP";

export type GroupOpsOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: GroupOpsErrorCode };

function operatorOf(actor: GroupModerationActor): { operatorId: string } | null {
  return actor.kind === "operator" ? { operatorId: actor.operatorId } : null;
}

export function readGroupOpsState(storage: ChannelStorage): GroupOpsState | null {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return null;
  return {
    official: profile.official === 1,
    scam: profile.scam === 1,
    impersonation: profile.impersonation === 1,
    archived: profile.archived_at !== null,
    bannedAt: profile.banned_at ?? null,
    bannedReason: profile.banned_reason ?? null,
    bannedBy: profile.banned_by ?? null,
  };
}

export interface SetGroupOpsFlagsInput {
  readonly actor: GroupModerationActor;
  readonly patch: GroupOpsFlagPatch;
  readonly reason: GroupModerationReason;
  readonly detail: string | null;
  readonly now: string;
  readonly nowMs: number;
}

/**
 * 挂 / 摘官方、诈骗、冒充标识（运营主管）。互斥由 `applyGroupOpsFlags` 判定，冲突时整次不写。
 * 标识变化影响发现与搜索，刷新目录投影；群视图直接读群资料，不动成员收件箱副本。
 */
export function setGroupOpsFlags(
  storage: ChannelStorage,
  input: SetGroupOpsFlagsInput,
): GroupOpsOutcome<GroupOpsFlagState> {
  if (operatorOf(input.actor) === null) return { ok: false, error: "FORBIDDEN" };
  const profile = readGroupProfileRow(storage);
  if (profile === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  const next = applyGroupOpsFlags(
    {
      official: profile.official === 1,
      scam: profile.scam === 1,
      impersonation: profile.impersonation === 1,
    },
    input.patch,
  );
  if (!next.ok) return { ok: false, error: next.error };
  const current: GroupOpsFlagState = {
    official: profile.official === 1,
    scam: profile.scam === 1,
    impersonation: profile.impersonation === 1,
  };
  const changed = GROUP_OPS_FLAGS.filter((flag) => current[flag] !== next.flags[flag]);
  if (changed.length === 0) return { ok: true, value: next.flags };
  return storage.transactionSync(() => {
    storage.sql.exec(
      "UPDATE group_profile SET official = ?, scam = ?, impersonation = ? WHERE id = 1",
      next.flags.official ? 1 : 0,
      next.flags.scam ? 1 : 0,
      next.flags.impersonation ? 1 : 0,
    );
    // 每个变了的标识一条审计（SIGLA-2345）：运营台审计据 `change` 写「Added label Scam」。
    for (const flag of changed)
      writeGroupGovernanceAudit(storage, {
        action: "group_flag",
        actor: input.actor,
        targetUserId: null,
        channelId: null,
        seq: null,
        messageId: null,
        reason: input.reason,
        detail: input.detail,
        expiresAt: null,
        messageSnapshot: null,
        change: { kind: "label", label: flag, on: next.flags[flag] },
        now: input.now,
      });
    projectGroupDirectory(storage, input.nowMs);
    return { ok: true, value: next.flags };
  });
}

export interface SetGroupBannedInput {
  readonly actor: GroupModerationActor;
  readonly banned: boolean;
  readonly reason: GroupModerationReason;
  readonly detail: string | null;
  readonly now: string;
  readonly nowMs: number;
}

/**
 * 取缔 / 撤销取缔自建群（运营主管）。取缔 = 归档 + `banned_at`：群只读、退出目录与搜索；
 * 撤销 = 清 `banned_at` 与归档，回到可发言、可被发现。对自动群 / 已解散的群返回 `NOT_USER_GROUP`，
 * 避免误把生命周期归档当成取缔。
 */
export function setGroupBanned(
  storage: ChannelStorage,
  input: SetGroupBannedInput,
): GroupOpsOutcome<{ readonly banned: boolean; readonly archivedAt: string | null }> {
  if (operatorOf(input.actor) === null) return { ok: false, error: "FORBIDDEN" };
  const profile = readGroupProfileRow(storage);
  if (profile === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  // 取缔只对自建群（ADR-0282 §4）：自动群与运营建的官方群（origin 也是 user）都不行。
  if (profile.origin !== "user" || isOfficialGroupProfile(profile))
    return { ok: false, error: "NOT_USER_GROUP" };
  return storage.transactionSync(() => {
    if (input.banned) {
      if ((profile.banned_at ?? null) === null) {
        storage.sql.exec(
          `UPDATE group_profile SET archived_at = COALESCE(archived_at, ?), banned_at = ?,
             banned_reason = ?, banned_by = ? WHERE id = 1`,
          input.now,
          input.now,
          // 原因类别（备注在群治理审计的 detail 里，SIGLA-2345）。
          input.reason,
          input.actor.kind === "operator" ? input.actor.operatorId : null,
        );
        writeGroupGovernanceAudit(storage, {
          action: "group_ban",
          actor: input.actor,
          targetUserId: null,
          channelId: null,
          seq: null,
          messageId: null,
          reason: input.reason,
          detail: input.detail,
          expiresAt: null,
          messageSnapshot: null,
          now: input.now,
        });
        projectGroupLifecycle(storage, input.nowMs);
      }
      return {
        ok: true,
        value: { banned: true, archivedAt: input.now },
      };
    }
    if ((profile.banned_at ?? null) !== null) {
      storage.sql.exec(
        `UPDATE group_profile SET archived_at = NULL, banned_at = NULL, banned_reason = NULL,
           banned_by = NULL WHERE id = 1`,
      );
      writeGroupGovernanceAudit(storage, {
        action: "group_unban",
        actor: input.actor,
        targetUserId: null,
        channelId: null,
        seq: null,
        messageId: null,
        reason: input.reason,
        detail: input.detail,
        expiresAt: null,
        messageSnapshot: null,
        now: input.now,
      });
      projectGroupLifecycle(storage, input.nowMs);
    }
    return { ok: true, value: { banned: false, archivedAt: null } };
  });
}

/** 群里的一个 staff（owner / admin / moderator）与最近一次运营任命记录（SIGLA-2345）。 */
export interface GroupOpsStaffView {
  readonly userId: string;
  readonly role: GroupRole;
  readonly joinedAt: string;
  /** 最近一次把他任命为当前角色的运营审计；群主自己任免 / 没有记录 = null。 */
  readonly appointedBy: {
    readonly operatorId: string | null;
    readonly actorId: string;
    readonly at: string;
  } | null;
}

/** 运营台群详情的群资料（SIGLA-2345）：三轴、生命周期时刻、模板与频道。 */
export interface GroupOpsProfileView {
  readonly groupId: string;
  readonly name: string;
  readonly origin: GroupOrigin;
  readonly visibility: GroupVisibility;
  readonly groupKey: string | null;
  readonly ownerId: string | null;
  /** 运营建的官方群（origin = user + owner = Sigla 系统身份）。 */
  readonly officialGroup: boolean;
  readonly memberCount: number;
  readonly createdAt: string;
  readonly archivedAt: string | null;
  readonly untradableSince: string | null;
  readonly templateKind: "asset" | "outcome" | null;
  /** 单群覆盖了几个模板字段（`moderation` 内逐项计）。 */
  readonly overriddenFields: number;
  readonly redirectGroupId: string | null;
  readonly redirectName: string | null;
  readonly channels: readonly {
    readonly channelId: string;
    readonly name: string;
    readonly audience: string;
  }[];
}

/** 覆盖了几个字段（按运营台字段目录算，组合字段算一项；SIGLA-2346）。 */
function overriddenFieldsOf(json: string | null): number {
  return autoGroupOverriddenFieldIds(parseAutoGroupOverrides(json)).length;
}

const STAFF_RANK: Record<GroupRole, number> = { owner: 0, admin: 1, moderator: 2, member: 3 };

function readGroupStaff(
  storage: ChannelStorage,
  audit: readonly GroupGovernanceAuditView[],
): readonly GroupOpsStaffView[] {
  return storage.sql
    .exec<{ user_id: string; role: GroupRole; joined_at: string }>(
      "SELECT user_id, role, joined_at FROM group_members WHERE role != 'member'",
    )
    .toArray()
    .sort(
      (a, b) => STAFF_RANK[a.role] - STAFF_RANK[b.role] || a.joined_at.localeCompare(b.joined_at),
    )
    .map((row) => {
      const appointed = audit.find(
        (entry) =>
          entry.action === "group_moderator" &&
          entry.targetUserId === row.user_id &&
          entry.change?.kind === "role" &&
          entry.change.role === row.role,
      );
      return {
        userId: row.user_id,
        role: row.role,
        joinedAt: row.joined_at,
        appointedBy:
          appointed === undefined
            ? null
            : {
                operatorId: appointed.operatorId,
                actorId: appointed.actorId,
                at: appointed.createdAt,
              },
      };
    });
}

function readGroupOpsProfile(storage: ChannelStorage): GroupOpsProfileView | null {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return null;
  return {
    groupId: profile.group_id,
    name: profile.name,
    origin: profile.origin,
    visibility: profile.visibility,
    groupKey: profile.group_key,
    ownerId: profile.owner_id,
    officialGroup: isOfficialGroupProfile(profile),
    memberCount: profile.member_count,
    createdAt: profile.created_at,
    archivedAt: profile.archived_at,
    untradableSince: profile.untradable_since,
    templateKind: profile.template_kind,
    overriddenFields: overriddenFieldsOf(profile.template_overrides_json),
    redirectGroupId: profile.redirect_group_id ?? null,
    redirectName: profile.redirect_name ?? null,
    channels: readGroupChannels(storage).map((channel) => ({
      channelId: channel.channelId,
      name: channel.name,
      audience: channel.audience,
    })),
  };
}

/** 运营台群详情：群状态 + 群资料 + staff + 本群治理审计（新 → 旧，至多 200 条）。 */
export function readGroupOpsDetail(storage: ChannelStorage): {
  readonly state: GroupOpsState;
  readonly profile: GroupOpsProfileView;
  readonly staff: readonly GroupOpsStaffView[];
  readonly audit: readonly GroupOpsAuditView[];
} | null {
  const state = readGroupOpsState(storage);
  const profile = readGroupOpsProfile(storage);
  if (state === null || profile === null) return null;
  const audit = readGroupGovernanceAudit(storage, 200);
  return {
    state,
    profile,
    staff: readGroupStaff(storage, audit),
    audit: audit.map(withoutMessageSnapshot),
  };
}

/**
 * 删除前的墓碑快照（ADR-0279 §4，SIGLA-2345）：它是谁 + 整份群治理审计（保留 1 年）。群不存在 = null。
 * 审计入墓碑前剥掉消息快照：被删群的消息正文不随墓碑多留一年。
 */
export interface GroupTombstoneSnapshot {
  readonly groupId: string;
  readonly name: string;
  readonly origin: GroupOrigin;
  readonly visibility: GroupVisibility;
  readonly groupKey: string | null;
  readonly ownerId: string | null;
  readonly official: boolean;
  readonly scam: boolean;
  readonly impersonation: boolean;
  readonly createdAt: string;
  readonly archivedAt: string | null;
  readonly bannedAt: string | null;
  readonly bannedBy: string | null;
  readonly audit: readonly GroupOpsAuditView[];
}

export function readGroupTombstoneSnapshot(storage: ChannelStorage): GroupTombstoneSnapshot | null {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return null;
  return {
    groupId: profile.group_id,
    name: profile.name,
    origin: profile.origin,
    visibility: profile.visibility,
    groupKey: profile.group_key,
    ownerId: profile.owner_id,
    official: profile.official === 1,
    scam: profile.scam === 1,
    impersonation: profile.impersonation === 1,
    createdAt: profile.created_at,
    archivedAt: profile.archived_at,
    bannedAt: profile.banned_at ?? null,
    bannedBy: profile.banned_by ?? null,
    audit: readGroupGovernanceAudit(
      storage,
      GROUP_AUDIT_SNAPSHOT_MAX,
      GROUP_AUDIT_SNAPSHOT_MAX,
    ).map(withoutMessageSnapshot),
  };
}
