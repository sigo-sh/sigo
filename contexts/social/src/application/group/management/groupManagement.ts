// 群频道与角色管理用例（ADR-0278 §5 §6 §9，SIGLA-2308）：改群资料、频道增删改、任免、转让、解散。
// 全部跑在群 DO 的 SQLite 上：权限按当前成员行现场判（`domain/group/management/groupManagement`），
// 结果用联合类型（DO RPC 边界上自定义错误类会丢，只剩 message）。
import { newUlid } from "@sigla/shared-kernel";
import { isProtectedIdentityName } from "@sigla/users/server";

import {
  groupChannelIdOf,
  normalizeGroupDescription,
  normalizeGroupName,
} from "../../../domain/group/groupIdentity";
import {
  canAssignGroupRole,
  canDissolveGroup,
  canManageGroupSettings,
  canTransferGroupOwnership,
  GROUP_CHANNEL_LIMIT,
  groupChannelNameTaken,
  normalizeGroupChannelName,
  type GroupChannelDenial,
  type GroupRoleAssignment,
} from "../../../domain/group/management/groupManagement";
import type { ChannelAudience, ChannelPostPolicy, GroupRole } from "../../../domain/social.types";
import type { GroupBanView, GroupChannelView } from "../../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../../infrastructure/sqlite/sqlStorage";
import {
  groupMemberRole,
  projectGroupLifecycle,
  projectGroupMembership,
  projectGroupProfileChange,
  readGroupProfileRow,
} from "../groupAuthority";
import { fail, ok, type GroupOutcome } from "../groupOutcome";

interface ChannelRow extends SqlRow {
  readonly channel_id: string;
  readonly name: string;
  readonly audience: ChannelAudience;
  readonly post_policy: ChannelPostPolicy;
  readonly is_default: number;
  readonly position: number;
  readonly last_seq: number;
  readonly slow_mode_seconds: number;
}

const ACTIVE_CHANNELS =
  "SELECT channel_id, name, audience, post_policy, is_default, position, last_seq, slow_mode_seconds FROM group_channels WHERE deleted_at IS NULL";

function channelViewOf(row: ChannelRow): GroupChannelView {
  return {
    channelId: row.channel_id,
    name: row.name,
    audience: row.audience,
    postPolicy: row.post_policy,
    isDefault: row.is_default === 1,
    lastSeq: row.last_seq,
    slowModeSeconds: row.slow_mode_seconds,
  };
}

function activeChannels(storage: ChannelStorage): readonly ChannelRow[] {
  return storage.sql.exec<ChannelRow>(`${ACTIVE_CHANNELS} ORDER BY position, channel_id`).toArray();
}

function activeChannel(storage: ChannelStorage, channelId: string): ChannelRow | null {
  return (
    storage.sql.exec<ChannelRow>(`${ACTIVE_CHANNELS} AND channel_id = ?`, channelId).toArray()[0] ??
    null
  );
}

function groupArchived(storage: ChannelStorage): boolean {
  return readGroupProfileRow(storage)?.archived_at !== null;
}

function nameDenial(
  storage: ChannelStorage,
  name: string,
  operator: boolean,
  exceptChannelId: string | null,
): "PROTECTED_GROUP_NAME" | "CHANNEL_NAME_TAKEN" | null {
  if (!operator && isProtectedIdentityName(name)) return "PROTECTED_GROUP_NAME";
  if (
    groupChannelNameTaken(
      activeChannels(storage).map((channel) => ({
        channelId: channel.channel_id,
        name: channel.name,
      })),
      name,
      exceptChannelId,
    )
  )
    return "CHANNEL_NAME_TAKEN";
  return null;
}

export interface CreateGroupChannelInput {
  readonly actorId: string;
  readonly name: unknown;
  readonly audience: ChannelAudience;
  readonly postPolicy: ChannelPostPolicy;
  /** 运营账号（`badge = official`）：保护词豁免（ADR-0284 §5）。 */
  readonly operator?: boolean;
  readonly now: string;
  readonly nowMs: number;
}

/** admin 新建频道（ADR-0278 §6）：默认频道之外，受众 / 发言权任选；每群上限 20。 */
export function createGroupChannel(
  storage: ChannelStorage,
  input: CreateGroupChannelInput,
): GroupOutcome<GroupChannelView> {
  return storage.transactionSync(() => {
    if (readGroupProfileRow(storage) === null) return fail("GROUP_NOT_FOUND");
    if (groupArchived(storage)) return fail("GROUP_ARCHIVED");
    if (!canManageGroupSettings(groupMemberRole(storage, input.actorId))) return fail("FORBIDDEN");
    const name = normalizeGroupChannelName(input.name);
    if (name === null) return fail("INVALID_CHANNEL_NAME");
    const denial = nameDenial(storage, name, input.operator === true, null);
    if (denial !== null) return fail(denial);
    const channels = activeChannels(storage);
    if (channels.length >= GROUP_CHANNEL_LIMIT) return fail("CHANNEL_LIMIT");
    const channelId = groupChannelIdOf(newUlid());
    const nextPosition = channels.reduce((max, channel) => Math.max(max, channel.position), -1) + 1;
    storage.sql.exec(
      `INSERT INTO group_channels (channel_id, name, audience, post_policy, is_default, position, created_at, slow_mode_seconds)
       VALUES (?, ?, ?, ?, 0, ?, ?, 0)`,
      channelId,
      name,
      input.audience,
      input.postPolicy,
      nextPosition,
      input.now,
    );
    projectGroupProfileChange(storage, input.nowMs);
    const created = activeChannel(storage, channelId);
    return created === null ? fail("CHANNEL_NOT_FOUND") : ok(channelViewOf(created));
  });
}

export interface UpdateGroupChannelInput {
  readonly actorId: string;
  readonly channelId: string;
  readonly name?: unknown;
  readonly audience?: ChannelAudience;
  readonly postPolicy?: ChannelPostPolicy;
  readonly operator?: boolean;
  readonly nowMs: number;
}

/** admin 改频道：改名、受众、发言权。默认频道不可改受众（恒 members）。 */
export function updateGroupChannel(
  storage: ChannelStorage,
  input: UpdateGroupChannelInput,
): GroupOutcome<GroupChannelView> {
  return storage.transactionSync(() => {
    if (readGroupProfileRow(storage) === null) return fail("GROUP_NOT_FOUND");
    if (groupArchived(storage)) return fail("GROUP_ARCHIVED");
    if (!canManageGroupSettings(groupMemberRole(storage, input.actorId))) return fail("FORBIDDEN");
    const channel = activeChannel(storage, input.channelId);
    if (channel === null) return fail("CHANNEL_NOT_FOUND");
    const isDefault = channel.is_default === 1;
    if (isDefault && input.audience !== undefined && input.audience !== "members")
      return fail("DEFAULT_CHANNEL_IMMUTABLE");
    let name = channel.name;
    if (input.name !== undefined) {
      const normalized = normalizeGroupChannelName(input.name);
      if (normalized === null) return fail("INVALID_CHANNEL_NAME");
      const denial = nameDenial(storage, normalized, input.operator === true, channel.channel_id);
      if (denial !== null) return fail(denial);
      name = normalized;
    }
    storage.sql.exec(
      `UPDATE group_channels SET name = ?, audience = ?, post_policy = ? WHERE channel_id = ?`,
      name,
      isDefault ? "members" : (input.audience ?? channel.audience),
      input.postPolicy ?? channel.post_policy,
      channel.channel_id,
    );
    projectGroupProfileChange(storage, input.nowMs);
    const updated = activeChannel(storage, channel.channel_id);
    return updated === null ? fail("CHANNEL_NOT_FOUND") : ok(channelViewOf(updated));
  });
}

/** admin 删频道（软删）：默认频道不可删。历史消息随群保留，不在删除时抹除。 */
export function deleteGroupChannel(
  storage: ChannelStorage,
  input: {
    readonly actorId: string;
    readonly channelId: string;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupOutcome<{ readonly channelId: string }> {
  return storage.transactionSync(() => {
    if (readGroupProfileRow(storage) === null) return fail("GROUP_NOT_FOUND");
    if (groupArchived(storage)) return fail("GROUP_ARCHIVED");
    if (!canManageGroupSettings(groupMemberRole(storage, input.actorId))) return fail("FORBIDDEN");
    const channel = activeChannel(storage, input.channelId);
    if (channel === null) return fail("CHANNEL_NOT_FOUND");
    if (channel.is_default === 1) return fail("DEFAULT_CHANNEL_IMMUTABLE");
    storage.sql.exec(
      "UPDATE group_channels SET deleted_at = ? WHERE channel_id = ?",
      input.now,
      channel.channel_id,
    );
    projectGroupProfileChange(storage, input.nowMs);
    return ok({ channelId: channel.channel_id });
  });
}

/**
 * 改群简介（SIGLA-2329；admin 及以上，只限自建群——自动群 / 官方群资料归运营台）。
 * 空串 = 清空；超 300 字 / 含不可见字符 → INVALID_DESCRIPTION。
 */
export function setGroupDescription(
  storage: ChannelStorage,
  input: { readonly actorId: string; readonly description: unknown; readonly nowMs: number },
): GroupOutcome<{ readonly description: string | null }> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    if (groupArchived(storage)) return fail("GROUP_ARCHIVED");
    if (profile.origin !== "user") return fail("FORBIDDEN");
    if (!canManageGroupSettings(groupMemberRole(storage, input.actorId))) return fail("FORBIDDEN");
    const normalized = normalizeGroupDescription(input.description);
    if (!normalized.ok) return fail("INVALID_DESCRIPTION");
    storage.sql.exec(
      "UPDATE group_profile SET description = ? WHERE id = 1",
      normalized.description,
    );
    projectGroupProfileChange(storage, input.nowMs);
    return ok({ description: normalized.description });
  });
}

/**
 * 换 / 清群图标（SIGLA-2329；admin 及以上，只限自建群）：图标字节已由 Worker 扫描并写进 R2，这里只换版本 ID。
 * 回旧版本 ID，Worker 据此删旧对象（删失败只留孤儿对象，不影响读）。
 */
export function setGroupIcon(
  storage: ChannelStorage,
  input: { readonly actorId: string; readonly iconId: string | null; readonly nowMs: number },
): GroupOutcome<{ readonly iconId: string | null; readonly previousIconId: string | null }> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    if (groupArchived(storage)) return fail("GROUP_ARCHIVED");
    if (profile.origin !== "user") return fail("FORBIDDEN");
    if (!canManageGroupSettings(groupMemberRole(storage, input.actorId))) return fail("FORBIDDEN");
    storage.sql.exec("UPDATE group_profile SET icon_id = ? WHERE id = 1", input.iconId);
    projectGroupProfileChange(storage, input.nowMs);
    return ok({ iconId: input.iconId, previousIconId: profile.icon_id ?? null });
  });
}

/** 能不能换本群图标（Worker 在收字节、写 R2 之前先问一次，省掉无权限的上传）。 */
export function canSetGroupIcon(storage: ChannelStorage, actorId: string): GroupOutcome<null> {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return fail("GROUP_NOT_FOUND");
  if (groupArchived(storage)) return fail("GROUP_ARCHIVED");
  if (profile.origin !== "user" || !canManageGroupSettings(groupMemberRole(storage, actorId)))
    return fail("FORBIDDEN");
  return ok(null);
}

export interface RenameGroupInput {
  readonly actorId: string;
  readonly name: unknown;
  readonly operator?: boolean;
  readonly nowMs: number;
}

/** admin 改群名（保护词同建群口径，运营账号豁免）。 */
export function renameGroup(
  storage: ChannelStorage,
  input: RenameGroupInput,
): GroupOutcome<{ readonly name: string }> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    if (groupArchived(storage)) return fail("GROUP_ARCHIVED");
    if (!canManageGroupSettings(groupMemberRole(storage, input.actorId))) return fail("FORBIDDEN");
    const name = normalizeGroupName(input.name);
    if (name === null) return fail("INVALID_GROUP_NAME");
    if (input.operator !== true && isProtectedIdentityName(name))
      return fail("PROTECTED_GROUP_NAME");
    storage.sql.exec("UPDATE group_profile SET name = ? WHERE id = 1", name);
    projectGroupProfileChange(storage, input.nowMs);
    return ok({ name });
  });
}

/** 本群封禁名单（admin 及以上，SIGLA-2329）：最近封禁的在前，至多 500 条。 */
export function listGroupBans(
  storage: ChannelStorage,
  input: { readonly actorId: string },
): GroupOutcome<readonly GroupBanView[]> {
  if (readGroupProfileRow(storage) === null) return fail("GROUP_NOT_FOUND");
  if (!canManageGroupSettings(groupMemberRole(storage, input.actorId))) return fail("FORBIDDEN");
  return ok(
    storage.sql
      .exec<{ user_id: string; banned_at: string; reason_code: string | null }>(
        "SELECT user_id, banned_at, reason_code FROM group_bans ORDER BY banned_at DESC, user_id LIMIT 500",
      )
      .toArray()
      .map((row) => ({ userId: row.user_id, bannedAt: row.banned_at, reason: row.reason_code })),
  );
}

export interface SetGroupMemberRoleInput {
  readonly actorId: string;
  readonly targetUserId: string;
  readonly role: GroupRoleAssignment;
  readonly nowMs: number;
}

/** 任免：admin 任命 / 撤销 moderator，owner 再能任命 / 撤销 admin（高一级才能动低一级）。 */
export function setGroupMemberRole(
  storage: ChannelStorage,
  input: SetGroupMemberRoleInput,
): GroupOutcome<{ readonly role: GroupRole }> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    if (groupArchived(storage)) return fail("GROUP_ARCHIVED");
    const actorRole = groupMemberRole(storage, input.actorId);
    const targetRole = groupMemberRole(storage, input.targetUserId);
    if (targetRole === null) return fail("MEMBER_NOT_FOUND");
    if (
      !canAssignGroupRole({
        actorId: input.actorId,
        actorRole,
        targetUserId: input.targetUserId,
        targetRole,
        nextRole: input.role,
      })
    )
      return fail("FORBIDDEN");
    storage.sql.exec(
      "UPDATE group_members SET role = ? WHERE user_id = ?",
      input.role,
      input.targetUserId,
    );
    projectGroupMembership(storage, input.targetUserId, input.nowMs);
    return ok({ role: input.role });
  });
}

export interface TransferGroupOwnershipInput {
  readonly actorId: string;
  readonly targetUserId: string;
  readonly nowMs: number;
}

/** owner 转让（ADR-0278 §9）：原 owner 降为 admin，目标升为 owner；群目录 owner 同步更新。 */
export function transferGroupOwnership(
  storage: ChannelStorage,
  input: TransferGroupOwnershipInput,
): GroupOutcome<{ readonly ownerId: string; readonly myRole: GroupRole }> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    if (groupArchived(storage)) return fail("GROUP_ARCHIVED");
    const actorRole = groupMemberRole(storage, input.actorId);
    if (!canTransferGroupOwnership(actorRole, profile.origin)) return fail("FORBIDDEN");
    if (input.targetUserId === input.actorId) return fail("BAD_REQUEST");
    const targetRole = groupMemberRole(storage, input.targetUserId);
    if (targetRole === null) return fail("MEMBER_NOT_FOUND");
    // 唯一 owner 索引要求先把原 owner 降级，再把目标升上去。
    storage.sql.exec("UPDATE group_members SET role = 'admin' WHERE user_id = ?", input.actorId);
    storage.sql.exec(
      "UPDATE group_members SET role = 'owner' WHERE user_id = ?",
      input.targetUserId,
    );
    storage.sql.exec("UPDATE group_profile SET owner_id = ? WHERE id = 1", input.targetUserId);
    projectGroupMembership(storage, input.actorId, input.nowMs);
    projectGroupMembership(storage, input.targetUserId, input.nowMs);
    projectGroupProfileChange(storage, input.nowMs);
    return ok({ ownerId: input.targetUserId, myRole: "admin" as const });
  });
}

export interface DissolveGroupInput {
  readonly actorId: string;
  readonly now: string;
  readonly nowMs: number;
}

/**
 * 解散 = 归档（ADR-0278 §9）：成员只读、退出发现与搜索，30 天后删除（`groupRetention`）。
 * 幂等：已解散原样回同一个归档时刻。
 */
export function dissolveGroup(
  storage: ChannelStorage,
  input: DissolveGroupInput,
): GroupOutcome<{ readonly archivedAt: string }> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    const actorRole = groupMemberRole(storage, input.actorId);
    if (!canDissolveGroup(actorRole, profile.origin)) return fail("FORBIDDEN");
    if (profile.archived_at !== null) return ok({ archivedAt: profile.archived_at });
    storage.sql.exec("UPDATE group_profile SET archived_at = ? WHERE id = 1", input.now);
    projectGroupLifecycle(storage, input.nowMs);
    return ok({ archivedAt: input.now });
  });
}
