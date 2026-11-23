// 群 DO 的成员与群资料用例（ADR-0278 / ADR-0279 §1 §4，SIGLA-2289）：建群、加入、退出、群视图、领票判定。
// 全部是对群 DO 存储的同步函数，壳（apps/server 的 SocialGroup）只把它们接到 RPC 上。
// 结果用联合类型而不是抛错：DO RPC 边界上自定义错误类会丢，只剩 message。
import { newUlid } from "@sigla/shared-kernel";

import { isDmImageOnlyBody } from "../../domain/dm/dmMedia";
import { autoGroupLifecycleStep } from "../../domain/group/autoGroupLifecycle";
import {
  effectiveAutoGroupTemplate,
  parseAutoGroupOverrides,
  type AutoGroupTemplate,
  type AutoGroupTemplateKind,
  type AutoGroupTemplateOverrides,
} from "../../domain/group/autoGroupTemplate";
import { canReadGroupChannel, type GroupReader } from "../../domain/group/groupChannels";
import { groupSymbolKeyOf, normalizeGroupSearchText } from "../../domain/group/groupDiscovery";
import { groupIconPath } from "../../domain/group/groupIdentity";
import { isGroupStaff } from "../../domain/group/groupRoles";
import { USER_GROUP_MODERATION } from "../../domain/group/groupSendRules";
import type {
  ChannelAudience,
  ChannelPostPolicy,
  GroupOrigin,
  GroupRole,
  GroupVisibility,
} from "../../domain/social.types";
import { DEFAULT_CHANNEL_NAME, GROUP_MEMBER_LIMIT } from "../../domain/socialRules";
import type { GroupMemberSnapshotInput } from "../../domain/standing/socialStanding";
import type {
  GroupChannelHeadView,
  GroupLatestMessageView,
} from "../../domain/value-objects/groupInboxProtocol";
import {
  GROUP_SYSTEM_SENDER_ID,
  type GroupChannelHead,
  type GroupChannelView,
  type GroupHttpError,
  type GroupNoticeView,
  type GroupRaidView,
  type GroupView,
  type MarketGroupPreviewMessage,
} from "../../domain/value-objects/groupProtocol";
import type { ChannelStorage, SqlRow } from "../../infrastructure/sqlite/sqlStorage";
import {
  maybeAutoEnableGroupRaid,
  readGroupRaidState,
  type GroupRaidNotice,
} from "./groupModerationSettings";
import { fail, ok, type GroupOutcome } from "./groupOutcome";
import { enqueueGroupProjection, GROUP_PROJECTION_TOPIC } from "./groupProjectionOutbox";
import {
  groupMemberSocialSuspended,
  groupMemberTimedOutUntil,
  groupModerationConfigJson,
} from "./groupSendState";

interface ProfileBaseRow extends SqlRow {
  readonly group_id: string;
  readonly name: string;
  readonly origin: GroupOrigin;
  readonly visibility: GroupVisibility;
  readonly owner_id: string | null;
  readonly member_count: number;
  readonly projection_version: number;
  readonly last_active_at: string;
  readonly projected_active_at: string;
  readonly created_at: string;
  readonly archived_at: string | null;
  readonly group_key: string | null;
  readonly template_kind: AutoGroupTemplateKind | null;
  readonly template_overrides_json: string | null;
  readonly moderation_json: string | null;
  readonly official: number;
  readonly untradable_since: string | null;
  readonly purge_requested: number;
}

/**
 * 按 schema 版本后加的列：可选列不能写进 `extends SqlRow` 的 interface（壳 tsc 未开 exactOptionalPropertyTypes 时
 * 可选属性含 undefined，与索引签名冲突 TS2411），故单列一个 interface 交叉进行类型；赋给 `SqlRow` 时 TS 对可选属性剥掉 undefined。
 */
interface ProfileLateColumns {
  /** 运营台标识与取缔（SIGLA-2313）；schema v19 之前的行按 0 / null 读。 */
  readonly scam?: number;
  readonly impersonation?: number;
  readonly banned_at?: string | null;
  readonly banned_reason?: string | null;
  readonly banned_by?: string | null;
  /** 私密群「需要审批」（SIGLA-2307）；schema v16 之前的行按 0 读。 */
  readonly approval_required?: number;
  /** 合并后的目标群（SIGLA-2314）；schema v20 之前的行按 null 读。 */
  readonly redirect_group_id?: string | null;
  readonly redirect_name?: string | null;
  /** 群简介与图标版本（SIGLA-2329）；schema v21 之前的行按 null 读。 */
  readonly description?: string | null;
  readonly icon_id?: string | null;
}

type ProfileRow = ProfileBaseRow & ProfileLateColumns;

interface ChannelRow extends SqlRow {
  readonly channel_id: string;
  readonly name: string;
  readonly audience: ChannelAudience;
  readonly post_policy: ChannelPostPolicy;
  readonly is_default: number;
  readonly last_seq: number;
  readonly last_message_at: string | null;
}

/** 只有 `readGroupChannels` 选了 `slow_mode_seconds`。 */
type ChannelWithSlowModeRow = ChannelRow & { readonly slow_mode_seconds: number };

export interface GroupProfile {
  readonly groupId: string;
  readonly name: string;
  readonly origin: GroupOrigin;
  readonly visibility: GroupVisibility;
  readonly memberCount: number;
  readonly archived: boolean;
}

export function readGroupProfileRow(storage: ChannelStorage): ProfileRow | null {
  return (
    storage.sql.exec<ProfileRow>("SELECT * FROM group_profile WHERE id = 1").toArray()[0] ?? null
  );
}

export function groupMemberRole(storage: ChannelStorage, userId: string): GroupRole | null {
  const [row] = storage.sql
    .exec<{ role: GroupRole }>("SELECT role FROM group_members WHERE user_id = ?", userId)
    .toArray();
  return row?.role ?? null;
}

/** 被封禁者（ADR-0279 §7，SIGLA-2297）：封禁优先于成员资格——领票、读历史 / 快照都拒。 */
export function groupIsBanned(storage: ChannelStorage, userId: string): boolean {
  return (
    storage.sql
      .exec<{ user_id: string }>("SELECT user_id FROM group_bans WHERE user_id = ?", userId)
      .toArray().length > 0
  );
}

export function readGroupChannels(storage: ChannelStorage): readonly GroupChannelView[] {
  return storage.sql
    .exec<ChannelWithSlowModeRow>(
      "SELECT channel_id, name, audience, post_policy, is_default, last_seq, last_message_at, slow_mode_seconds FROM group_channels WHERE deleted_at IS NULL ORDER BY position, channel_id",
    )
    .toArray()
    .map((row) => ({
      channelId: row.channel_id,
      name: row.name,
      audience: row.audience,
      postPolicy: row.post_policy,
      isDefault: row.is_default === 1,
      lastSeq: row.last_seq,
      slowModeSeconds: row.slow_mode_seconds,
    }));
}

/** 群头快照（ADR-0281 §5）：各频道 lastSeq / lastMessageAt + 整群最新一条预览。含 staff 频道，调用方按角色过滤。 */
export interface GroupHeadSnapshot {
  readonly groupId: string;
  readonly name: string;
  readonly visibility: GroupVisibility;
  readonly archived: boolean;
  readonly channels: readonly GroupChannelHeadView[];
  readonly latest: GroupLatestMessageView | null;
  /** 列表行头像素材（SIGLA-2332）：群键（自建群 null）、官方标识、群图标读路径。 */
  readonly groupKey: string | null;
  readonly official: boolean;
  readonly iconUrl: string | null;
}

export function groupHeadSnapshot(storage: ChannelStorage): GroupHeadSnapshot | null {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return null;
  const rows = storage.sql
    .exec<ChannelRow>(
      "SELECT channel_id, name, audience, post_policy, is_default, last_seq, last_message_at FROM group_channels WHERE deleted_at IS NULL ORDER BY position, channel_id",
    )
    .toArray();
  // 预览只取受众为全体成员的频道里最新的一条（staff 内容不往全群预览里漏）。
  const newest = rows
    .filter((row) => row.audience === "members" && row.last_message_at !== null)
    .sort((a, b) =>
      a.last_message_at === b.last_message_at
        ? 0
        : a.last_message_at! < b.last_message_at!
          ? 1
          : -1,
    )[0];
  const latest =
    newest === undefined
      ? null
      : (() => {
          const [message] = storage.sql
            .exec<{ seq: number; sender_id: string; body: string | null; kind: string }>(
              "SELECT seq, sender_id, body, kind FROM group_messages WHERE channel_id = ? AND seq = ? AND moderation = 'visible'",
              newest.channel_id,
              newest.last_seq,
            )
            .toArray();
          // 系统消息（群规，SIGLA-2298）不进列表预览：新落地的群在列表里显示「还没有消息」。
          if (message === undefined || message.kind === "system") return null;
          // 纯图片消息的哨兵正文不进预览；有图另给标记，壳按私信同口径显示 📷（SIGLA-2294）。
          const body =
            message.body === null || isDmImageOnlyBody(message.body) ? null : message.body;
          const preview = body === null ? null : [...body].slice(0, 120).join("");
          const hasImage =
            message.body !== null &&
            storage.sql
              .exec<{ n: number }>(
                "SELECT COUNT(*) AS n FROM group_message_attachments WHERE channel_id = ? AND seq = ?",
                newest.channel_id,
                message.seq,
              )
              .one().n > 0;
          return {
            channelId: newest.channel_id,
            seq: message.seq,
            senderId: message.sender_id,
            preview,
            hasImage,
            at: newest.last_message_at!,
          };
        })();
  return {
    groupId: profile.group_id,
    name: profile.name,
    visibility: profile.visibility,
    archived: profile.archived_at !== null,
    groupKey: profile.group_key,
    official: profile.official === 1,
    iconUrl: groupIconPath(profile.group_id, profile.icon_id ?? null),
    channels: rows.map((row) => ({
      channelId: row.channel_id,
      audience: row.audience,
      lastSeq: row.last_seq,
      lastMessageAt: row.last_message_at,
    })),
    latest,
  };
}

/** 嵌入预览：默认频道最新 3 条 + head + 扇出在线数（ADR-0284 §1，SIGLA-2299）。 */
export interface GroupPreview {
  readonly headSeq: number;
  readonly onlineCount: number;
  readonly messages: readonly MarketGroupPreviewMessage[];
}

/**
 * 一个群在默认频道的最新 3 条可预览消息（旧 → 新）。
 * 系统消息（群规）与已删消息不进预览；纯图片消息正文为 null、带 `hasImage`。
 * 角色是读这一刻的成员行（角色徽章），不是消息里写死的快照。
 */
export function groupPreviewSnapshot(
  storage: ChannelStorage,
): Omit<GroupPreview, "onlineCount"> | null {
  if (readGroupProfileRow(storage) === null) return null;
  const [channel] = storage.sql
    .exec<{ channel_id: string; last_seq: number }>(
      "SELECT channel_id, last_seq FROM group_channels WHERE is_default = 1 AND deleted_at IS NULL",
    )
    .toArray();
  if (channel === undefined) return { headSeq: 0, messages: [] };
  const rows = storage.sql
    .exec<{
      seq: number;
      sender_id: string;
      body: string | null;
      created_at: string;
    }>(
      `SELECT seq, sender_id, body, created_at FROM group_messages
WHERE channel_id = ? AND kind <> 'system' AND deleted_at IS NULL AND moderation = 'visible'
ORDER BY seq DESC LIMIT 3`,
      channel.channel_id,
    )
    .toArray();
  const messages = rows
    .map((row): MarketGroupPreviewMessage => {
      const [member] = storage.sql
        .exec<{ role: GroupRole }>(
          "SELECT role FROM group_members WHERE user_id = ?",
          row.sender_id,
        )
        .toArray();
      const hasImage =
        storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM group_message_attachments WHERE channel_id = ? AND seq = ?",
            channel.channel_id,
            row.seq,
          )
          .one().n > 0;
      const body = row.body === null || isDmImageOnlyBody(row.body) ? null : row.body;
      return {
        seq: row.seq,
        senderId: row.sender_id,
        role: member?.role ?? null,
        body: body === null ? null : [...body].slice(0, 120).join(""),
        hasImage,
        at: row.created_at,
      };
    })
    .reverse();
  return { headSeq: channel.last_seq, messages };
}

/** 读者身份：成员按角色；非成员在公开群是访客，在私密群没有身份（null = 群对他不存在）。封禁 = 没有身份。 */
export function groupReaderOf(storage: ChannelStorage, userId: string | null): GroupReader | null {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return null;
  if (userId !== null) {
    if (groupIsBanned(storage, userId)) return null;
    const role = groupMemberRole(storage, userId);
    if (role !== null) return { kind: "member", role };
  }
  return profile.visibility === "public" ? { kind: "viewer" } : null;
}

/** 读路径准入（ADR-0279 §7，SIGLA-2297）：只判封禁与频道可读性，不读正文。SIG-42 从群 DO 搬来，DO 与内存 host 共用。 */
export type GroupChannelAccess =
  | { readonly kind: "ok"; readonly lastSeq: number }
  | { readonly kind: "banned" }
  | { readonly kind: "denied" };

export function groupChannelAccess(
  storage: ChannelStorage,
  userId: string | null,
  channelId: string,
): GroupChannelAccess {
  if (userId !== null && groupIsBanned(storage, userId)) return { kind: "banned" };
  const reader = groupReaderOf(storage, userId);
  if (reader === null) return { kind: "denied" };
  const [channel] = storage.sql
    .exec<{ audience: ChannelAudience; last_seq: number }>(
      "SELECT audience, last_seq FROM group_channels WHERE channel_id = ? AND deleted_at IS NULL",
      channelId,
    )
    .toArray();
  if (channel === undefined || !canReadGroupChannel(reader, channel.audience))
    return { kind: "denied" };
  return { kind: "ok", lastSeq: channel.last_seq };
}

/** 把群目录投影排进 outbox（版本已由调用方 +1）；调用方负责事务。 */
function enqueueDirectoryProjection(
  storage: ChannelStorage,
  profile: ProfileRow,
  nowMs: number,
): void {
  enqueueGroupProjection(
    storage,
    {
      kind: "directory",
      groupId: profile.group_id,
      name: profile.name,
      origin: profile.origin,
      visibility: profile.visibility,
      ownerId: profile.owner_id,
      memberCount: profile.member_count,
      createdAt: profile.created_at,
      lastActiveAt: profile.last_active_at,
      archivedAt: profile.archived_at,
      groupKey: profile.group_key,
      official: profile.official === 1,
      scam: profile.scam === 1,
      impersonation: profile.impersonation === 1,
      bannedAt: profile.banned_at ?? null,
      // 搜索 / 目录的排序信号（ADR-0284 §5，SIGLA-2301）：随目录投影一起写回 D1。
      messages24h: groupMessages24h(storage, nowMs),
      nameKey: normalizeGroupSearchText(profile.name),
      symbolKey: groupSymbolKeyOf(profile.group_key),
      version: profile.projection_version,
    },
    nowMs,
  );
}

/** 一个人的成员关系投影（D1）与本人收件箱副本（ADR-0281 §3）；`role = null` = 已不是成员。 */
function enqueueMembershipProjections(
  storage: ChannelStorage,
  profile: ProfileRow,
  member: {
    readonly userId: string;
    readonly role: GroupRole | null;
    readonly joinedAt: string | null;
    readonly timedOutUntil?: string | null;
  },
  nowMs: number,
): void {
  enqueueGroupProjection(
    storage,
    {
      kind: "membership",
      groupId: profile.group_id,
      userId: member.userId,
      role: member.role,
      joinedAt: member.joinedAt,
      timedOutUntil: member.timedOutUntil ?? null,
      version: profile.projection_version,
    },
    nowMs,
  );
  enqueueGroupProjection(
    storage,
    {
      kind: "inboxMembership",
      groupId: profile.group_id,
      userId: member.userId,
      name: profile.name,
      visibility: profile.visibility,
      role: member.role,
      joinedAt: member.joinedAt,
      archivedAt: profile.archived_at,
      // 加入时把各频道当时的 head 一并带给本人收件箱 DO（ADR-0281 §3）：游标从这里起，不会一进群几千条未读。
      heads:
        member.role === null
          ? []
          : readGroupChannels(storage).map((channel) => ({
              channelId: channel.channelId,
              lastSeq: channel.lastSeq,
            })),
      version: profile.projection_version,
    },
    nowMs,
  );
}

/** 把群目录投影排进 outbox（版本 +1）；调用方负责事务。 */
function projectDirectory(storage: ChannelStorage, nowMs: number): void {
  storage.sql.exec("UPDATE group_profile SET projection_version = projection_version + 1");
  const profile = readGroupProfileRow(storage);
  if (profile === null) return;
  enqueueDirectoryProjection(storage, profile, nowMs);
}

/** 群资料变了（名称 / 人数 / 可见性）：刷新目录投影；调用方负责事务。 */
export function projectGroupDirectory(storage: ChannelStorage, nowMs: number): void {
  projectDirectory(storage, nowMs);
}

/** 把某人的成员关系投影（D1 + 本人收件箱副本）排进 outbox；调用方负责事务（处置 / 移出 / 封禁共用）。 */
export function projectGroupMembership(
  storage: ChannelStorage,
  userId: string,
  nowMs: number,
): void {
  projectMembership(storage, userId, nowMs);
}

function projectMembership(storage: ChannelStorage, userId: string, nowMs: number): void {
  // 每次成员行变化都推进投影时钟（SIGLA-2329）：D1 / 收件箱只收更新的版本，任免 / 禁言这类
  // 不动目录的变更若沿用旧版本会被当成重投丢掉。
  storage.sql.exec("UPDATE group_profile SET projection_version = projection_version + 1");
  const profile = readGroupProfileRow(storage);
  if (profile === null) return;
  const [member] = storage.sql
    .exec<{ role: GroupRole; joined_at: string; timed_out_until: string | null }>(
      "SELECT role, joined_at, timed_out_until FROM group_members WHERE user_id = ?",
      userId,
    )
    .toArray();
  enqueueMembershipProjections(
    storage,
    profile,
    {
      userId,
      role: member?.role ?? null,
      joinedAt: member?.joined_at ?? null,
      timedOutUntil: member?.timed_out_until ?? null,
    },
    nowMs,
  );
}

/**
 * 生命周期变了（归档 / 复活）：版本 +1，目录与**每个成员**的收件箱副本一起刷新——
 * 归档群的条目在列表里只读、不计新未读；复活后回到可发言（ADR-0280 §5，SIGLA-2300）。
 */
function projectLifecycle(storage: ChannelStorage, nowMs: number): void {
  storage.sql.exec("UPDATE group_profile SET projection_version = projection_version + 1");
  const profile = readGroupProfileRow(storage);
  if (profile === null) return;
  enqueueDirectoryProjection(storage, profile, nowMs);
  for (const member of storage.sql
    .exec<{
      user_id: string;
      role: GroupRole;
      joined_at: string;
      timed_out_until: string | null;
    }>("SELECT user_id, role, joined_at, timed_out_until FROM group_members")
    .toArray())
    // 全员重投也要带上禁言到期：D1 投影整行覆盖，漏了就把成员列表的「Muted · 剩余」冲掉（SIGLA-2333）。
    enqueueMembershipProjections(
      storage,
      profile,
      {
        userId: member.user_id,
        role: member.role,
        joinedAt: member.joined_at,
        timedOutUntil: member.timed_out_until,
      },
      nowMs,
    );
}

/** 生命周期变了（归档 / 复活 / 解散）：刷新目录与每个成员的收件箱副本；调用方负责事务。 */
export function projectGroupLifecycle(storage: ChannelStorage, nowMs: number): void {
  projectLifecycle(storage, nowMs);
}

/** 群资料 / 频道表变了（改名、增删频道）：目录与每个成员的收件箱副本一起刷新；调用方负责事务。 */
export function projectGroupProfileChange(storage: ChannelStorage, nowMs: number): void {
  projectLifecycle(storage, nowMs);
}

export interface CreateUserGroupInput {
  readonly groupId: string;
  readonly defaultChannelId: string;
  readonly name: string;
  readonly ownerId: string;
  readonly now: string;
  readonly nowMs: number;
  /** 可见性（ADR-0278 §2 §7，SIGLA-2307）：省略 = public（旧客户端兼容）。 */
  readonly visibility?: GroupVisibility;
  /** 私密群的「需要审批」开关；公开群忽略。 */
  readonly approvalRequired?: boolean;
  /** owner 的信任档 / 合规快照（ADR-0282 §3 §8，SIGLA-2302）；省略 = 新成员档、未同意（fail closed）。 */
  readonly ownerSnapshot?: GroupMemberSnapshotInput;
}

/** 成员快照的形状住在社交身份 domain（SIG-30），这里沿用原名导出。 */
export type { GroupMemberSnapshotInput };

/**
 * 建自建公开群（v1 曳光弹）：群资料 + 默认频道 + owner 成员行 + 两份投影，同一事务。
 * 幂等：同一 owner 重放同一次建群原样回默认频道；群 ID 已被别人占用（理论上不会，ULID）→ GROUP_NOT_FOUND。
 */
export function createUserGroup(
  storage: ChannelStorage,
  input: CreateUserGroupInput,
): GroupOutcome<{ readonly defaultChannelId: string }> {
  return storage.transactionSync(() => {
    const existing = readGroupProfileRow(storage);
    if (existing !== null) {
      const fallback = readGroupChannels(storage).find((channel) => channel.isDefault);
      return existing.owner_id === input.ownerId && fallback !== undefined
        ? ok({ defaultChannelId: fallback.channelId })
        : fail("GROUP_NOT_FOUND");
    }
    storage.sql.exec(
      `INSERT INTO group_profile (id, group_id, name, origin, visibility, owner_id, member_count,
         last_active_at, projected_active_at, created_at, moderation_json, approval_required)
       VALUES (1, ?, ?, 'user', ?, ?, 1, ?, ?, ?, ?, ?)`,
      input.groupId,
      input.name,
      (input.visibility ?? "public") === "private" ? "private" : "public",
      input.ownerId,
      input.now,
      input.now,
      input.now,
      groupModerationConfigJson(undefined, "user"),
      input.visibility === "private" && input.approvalRequired === true ? 1 : 0,
    );
    storage.sql.exec(
      `INSERT INTO group_channels (channel_id, name, audience, post_policy, is_default, position, created_at, slow_mode_seconds)
       VALUES (?, ?, 'members', 'everyone', 1, 0, ?, ?)`,
      input.defaultChannelId,
      DEFAULT_CHANNEL_NAME,
      input.now,
      USER_GROUP_MODERATION.defaultSlowModeSeconds,
    );
    storage.sql.exec(
      `INSERT INTO group_members (user_id, role, joined_at, trust_tier, trust_tier_at, social_suspended, social_suspended_until, terms_accepted)
       VALUES (?, 'owner', ?, ?, ?, ?, ?, ?)`,
      input.ownerId,
      input.now,
      input.ownerSnapshot?.trustTier ?? "new",
      input.ownerSnapshot === undefined
        ? null
        : new Date(input.ownerSnapshot.snapshotAtMs).toISOString(),
      input.ownerSnapshot?.suspended === true ? 1 : 0,
      input.ownerSnapshot?.suspended === true ? (input.ownerSnapshot.suspendedUntil ?? null) : null,
      input.ownerSnapshot?.termsAccepted === true ? 1 : 0,
    );
    projectDirectory(storage, input.nowMs);
    projectMembership(storage, input.ownerId, input.nowMs);
    return ok({ defaultChannelId: input.defaultChannelId });
  });
}

export interface MaterializeAutoGroupInput {
  readonly groupId: string;
  readonly groupKey: string;
  readonly origin: "asset" | "outcome";
  /** 由群键与 HL 元数据派生的群名（快照一份进群目录与收件箱条目）。 */
  readonly name: string;
  readonly official: boolean;
  /** 落地时的模板：只用它的频道结构；群规正文不写进消息（按引用现取）。 */
  readonly template: AutoGroupTemplate;
  readonly defaultChannelId: string;
  readonly staffChannelId: string;
  /** 群规系统消息的 ID（ULID）。 */
  readonly rulesMessageId: string;
  readonly now: string;
  readonly nowMs: number;
}

/**
 * 自动群落地（ADR-0280 §4 §6，SIGLA-2298）：群资料（owner = Sigla 运营系统身份，不插成员行）+ 按模板建默认频道与
 * staff 频道 + 默认频道第一条系统消息（群规）+ 目录投影，同一事务。幂等：已按同一群键落地过 → `materialized = false`；
 * 群 ID 被别的群占着（理论上不会，ULID）→ GROUP_NOT_FOUND。
 */
export function materializeAutoGroup(
  storage: ChannelStorage,
  input: MaterializeAutoGroupInput,
): GroupOutcome<{ readonly materialized: boolean }> {
  return storage.transactionSync(() => {
    const existing = readGroupProfileRow(storage);
    if (existing !== null)
      return existing.group_key === input.groupKey
        ? ok({ materialized: false })
        : fail("GROUP_NOT_FOUND");
    storage.sql.exec(
      `INSERT INTO group_profile (id, group_id, name, origin, visibility, owner_id, member_count,
         last_active_at, projected_active_at, created_at, group_key, template_kind, official, moderation_json)
       VALUES (1, ?, ?, ?, 'public', NULL, 0, ?, ?, ?, ?, ?, ?, ?)`,
      input.groupId,
      input.name,
      input.origin,
      input.now,
      input.now,
      input.now,
      input.groupKey,
      input.template.kind,
      input.official ? 1 : 0,
      JSON.stringify(input.template.moderation),
    );
    storage.sql.exec(
      `INSERT INTO group_channels (channel_id, name, audience, post_policy, is_default, position, created_at, slow_mode_seconds)
       VALUES (?, ?, 'members', 'everyone', 1, 0, ?, ?)`,
      input.defaultChannelId,
      input.template.defaultChannelName,
      input.now,
      input.template.moderation.defaultSlowModeSeconds,
    );
    storage.sql.exec(
      `INSERT INTO group_channels (channel_id, name, audience, post_policy, is_default, position, created_at, slow_mode_seconds)
       VALUES (?, ?, 'staff', 'staff', 0, 1, ?, 0)`,
      input.staffChannelId,
      input.template.staffChannelName,
      input.now,
    );
    // 群规 = 默认频道 seq 1 的系统消息；先 bump 再插（定序触发器要求）。
    storage.sql.exec(
      "UPDATE group_channels SET last_seq = 1, last_message_at = ? WHERE channel_id = ?",
      input.now,
      input.defaultChannelId,
    );
    storage.sql.exec(
      `INSERT INTO group_messages (channel_id, seq, message_id, sender_id, kind, body, created_at, system_kind)
       VALUES (?, 1, ?, ?, 'system', NULL, ?, 'rules')`,
      input.defaultChannelId,
      input.rulesMessageId,
      GROUP_SYSTEM_SENDER_ID,
      input.now,
    );
    projectDirectory(storage, input.nowMs);
    return ok({ materialized: true });
  });
}

/**
 * 对账推进生命周期（ADR-0280 §5，SIGLA-2300）：宽限起点、归档 / 复活都在群 DO 的同一事务里落库，归档 / 复活时
 * 刷新目录与每个成员的收件箱投影。幂等：同一份事实重复跑不改任何东西。
 */
export function advanceAutoGroupLifecycle(
  storage: ChannelStorage,
  input: {
    readonly anyTradable: boolean;
    readonly hasBindings: boolean;
    readonly nowMs: number;
  },
): { readonly archived: boolean; readonly revived: boolean } {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null || profile.group_key === null) return { archived: false, revived: false };
    // 合并源是终态（ADR-0280 §3，SIGLA-2314）：已改绑到目标群，不能因原市场重新可交易而复活。
    if ((profile.redirect_group_id ?? null) !== null) return { archived: false, revived: false };
    const step = autoGroupLifecycleStep({
      canRevive:
        profile.origin === "asset" ||
        (profile.group_key?.startsWith("outcome:recurring:") ?? false),
      archivedAtMs: profile.archived_at === null ? null : Date.parse(profile.archived_at),
      untradableSinceMs:
        profile.untradable_since === null ? null : Date.parse(profile.untradable_since),
      anyTradable: input.anyTradable,
      hasBindings: input.hasBindings,
      nowMs: input.nowMs,
    });
    if (!step.changed) return { archived: false, revived: false };
    storage.sql.exec(
      "UPDATE group_profile SET archived_at = ?, untradable_since = ? WHERE id = 1",
      step.archivedAtMs === null ? null : new Date(step.archivedAtMs).toISOString(),
      step.untradableSinceMs === null ? null : new Date(step.untradableSinceMs).toISOString(),
    );
    if (step.archivedNow || step.revivedNow) projectLifecycle(storage, Date.now());
    return { archived: step.archivedNow, revived: step.revivedNow };
  });
}

/**
 * 保留期满删除的群 DO 侧准备（ADR-0280 §5，SIGLA-2300）：版本 +1，给每个成员排一条「已不是成员」的收件箱投影
 *（列表里的条目随之消失），并打上 `purge_requested`。投影投递完由闹钟 `deleteAll()`；D1 登记与 R2 由壳删。
 * 返回 false = 群不存在 / 已经排过（幂等）。
 */
export function requestAutoGroupPurge(storage: ChannelStorage, nowMs: number): boolean {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null || profile.purge_requested === 1) return false;
    storage.sql.exec(
      "UPDATE group_profile SET purge_requested = 1, projection_version = projection_version + 1 WHERE id = 1",
    );
    const purged = readGroupProfileRow(storage);
    if (purged === null) return false;
    for (const member of storage.sql
      .exec<{ user_id: string }>("SELECT user_id FROM group_members")
      .toArray())
      enqueueMembershipProjections(
        storage,
        purged,
        { userId: member.user_id, role: null, joinedAt: null },
        nowMs,
      );
    return true;
  });
}

/**
 * 删除准备完成没有：已排过删除、且投影 outbox 一行不剩（闹钟据此清空群 DO 存储）。dead 行也算没完成——清了群而成员收件箱里
 * 的移除没投到，会留下幽灵群（SIG-52 review #5）；投影 topic 本就永不置 dead，dead 行只可能是历史遗留，留给运营处理。
 */
export function groupPurgeReady(storage: ChannelStorage): boolean {
  const profile = readGroupProfileRow(storage);
  if (profile === null || profile.purge_requested !== 1) return false;
  return (
    storage.sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM outbox WHERE topic = ?",
        GROUP_PROJECTION_TOPIC.name,
      )
      .one().n === 0
  );
}

/** 加入公开群：直接成为 member（幂等，已是成员原样回角色）。私密群不经这条路（SIGLA-2307）。 */
export function joinGroupMember(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly now: string;
    readonly nowMs: number;
    /** Worker 算好的信任档 / 合规快照（ADR-0282 §3 §8）；省略 = 新成员档、未同意。 */
    readonly snapshot?: GroupMemberSnapshotInput;
  },
): GroupOutcome<{
  readonly role: GroupRole;
  readonly joined: boolean;
  /** 这次加入触发防突袭自动开启时，staff 频道那条系统提示（调用方广播用）。 */
  readonly raidNotice?: GroupRaidNotice;
}> {
  return storage.transactionSync(() => {
    const profile = readGroupProfileRow(storage);
    if (profile === null) return fail("GROUP_NOT_FOUND");
    if (profile.visibility !== "public") return fail("GROUP_NOT_FOUND");
    return admitGroupMemberLocked(storage, profile, input);
  });
}

/**
 * 已获授权的入群（ADR-0278 §7，SIGLA-2307）：邀请链接 / 审批通过 / 群邀请接受共用。
 * 调用方已判过入口与权限；这里只兜封禁、人数、归档与幂等。必须在事务内调用。
 */
export function admitGroupMemberInTransaction(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly now: string;
    readonly nowMs: number;
    readonly snapshot?: GroupMemberSnapshotInput;
  },
): GroupOutcome<{
  readonly role: GroupRole;
  readonly joined: boolean;
  readonly raidNotice?: GroupRaidNotice;
}> {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return fail("GROUP_NOT_FOUND");
  return admitGroupMemberLocked(storage, profile, input);
}

export function admitGroupMember(
  storage: ChannelStorage,
  input: {
    readonly userId: string;
    readonly now: string;
    readonly nowMs: number;
    readonly snapshot?: GroupMemberSnapshotInput;
  },
): GroupOutcome<{
  readonly role: GroupRole;
  readonly joined: boolean;
  readonly raidNotice?: GroupRaidNotice;
}> {
  return storage.transactionSync(() => admitGroupMemberInTransaction(storage, input));
}

function admitGroupMemberLocked(
  storage: ChannelStorage,
  profile: ProfileRow,
  input: {
    readonly userId: string;
    readonly now: string;
    readonly nowMs: number;
    readonly snapshot?: GroupMemberSnapshotInput;
  },
): GroupOutcome<{
  readonly role: GroupRole;
  readonly joined: boolean;
  readonly raidNotice?: GroupRaidNotice;
}> {
  // 封禁优先于成员资格（ADR-0279 §7）：被封禁者不能再加入（嵌入预览上点加入由这里拒）。
  if (groupIsBanned(storage, input.userId)) return fail("BANNED");
  const role = groupMemberRole(storage, input.userId);
  if (role !== null) return ok({ role, joined: false });
  if (profile.archived_at !== null) return fail("GROUP_ARCHIVED");
  // 自建群上限 5000（ADR-0278 §9）：自动群 / 官方群无产品上限。
  if (profile.origin === "user" && profile.member_count >= GROUP_MEMBER_LIMIT)
    return fail("GROUP_FULL");
  storage.sql.exec(
    `INSERT INTO group_members (user_id, role, joined_at, trust_tier, trust_tier_at, social_suspended, social_suspended_until, terms_accepted)
     VALUES (?, 'member', ?, ?, ?, ?, ?, ?)`,
    input.userId,
    input.now,
    input.snapshot?.trustTier ?? "new",
    input.snapshot === undefined ? null : new Date(input.snapshot.snapshotAtMs).toISOString(),
    input.snapshot?.suspended === true ? 1 : 0,
    input.snapshot?.suspended === true ? (input.snapshot.suspendedUntil ?? null) : null,
    input.snapshot?.termsAccepted === true ? 1 : 0,
  );
  storage.sql.exec("UPDATE group_profile SET member_count = member_count + 1");
  storage.sql.exec("DELETE FROM group_all_subscribers WHERE user_id = ?", input.userId);
  // 防突袭（ADR-0282 §2，SIGLA-2303）：这笔加入让 1 分钟速率越阈值就自动开，并往 staff 频道留提示。
  const raidNotice = maybeAutoEnableGroupRaid(storage, {
    now: input.now,
    nowMs: input.nowMs,
    noticeMessageId: newUlid(),
  });
  projectDirectory(storage, input.nowMs);
  projectMembership(storage, input.userId, input.nowMs);
  return ok({
    role: "member" as const,
    joined: true,
    ...(raidNotice === null ? {} : { raidNotice }),
  });
}

/** 退群（幂等）。owner 须先转让（ADR-0278 §9），否则拒 OWNER_MUST_TRANSFER。 */
export function leaveGroupMember(
  storage: ChannelStorage,
  input: { readonly userId: string; readonly nowMs: number },
): GroupOutcome<{ readonly left: boolean }> {
  return storage.transactionSync(() => {
    if (readGroupProfileRow(storage) === null) return fail("GROUP_NOT_FOUND");
    const role = groupMemberRole(storage, input.userId);
    if (role === null) return ok({ left: false });
    if (role === "owner") return fail("OWNER_MUST_TRANSFER");
    storage.sql.exec("DELETE FROM group_members WHERE user_id = ?", input.userId);
    storage.sql.exec("DELETE FROM group_all_subscribers WHERE user_id = ?", input.userId);
    storage.sql.exec("UPDATE group_profile SET member_count = member_count - 1");
    projectDirectory(storage, input.nowMs);
    projectMembership(storage, input.userId, input.nowMs);
    return ok({ left: true });
  });
}

/** 群 DO 给出的群视图：比线上 `GroupView` 少群规正文与社区规则同意（都由 Worker 现取），多模板引用。 */
export interface GroupAuthorityView extends Omit<GroupView, "rules" | "termsAccepted"> {
  readonly autoTemplate: {
    readonly kind: AutoGroupTemplateKind;
    readonly overrides: AutoGroupTemplateOverrides;
  } | null;
}

function autoTemplateOf(profile: ProfileRow): GroupAuthorityView["autoTemplate"] {
  return profile.template_kind === null
    ? null
    : {
        kind: profile.template_kind,
        overrides: parseAutoGroupOverrides(profile.template_overrides_json),
      };
}

/** 群 DO 视图 + 当前模板 + 社区规则同意 → 线上群视图（自建群没有群规）。 */
export function presentGroupView(
  view: GroupAuthorityView,
  template: AutoGroupTemplate | null,
  termsAccepted = true,
): GroupView {
  const { autoTemplate, ...rest } = view;
  return {
    ...rest,
    termsAccepted,
    rules:
      autoTemplate === null || template === null
        ? null
        : effectiveAutoGroupTemplate(template, autoTemplate.overrides).rules,
  };
}

/** 群视图里带给本人的处置通知（ADR-0282 §4，SIGLA-2305）：新 → 旧，至多 20 条。 */
function noticesForView(
  storage: ChannelStorage,
  userId: string | null,
): readonly GroupNoticeView[] {
  if (userId === null) return [];
  return storage.sql
    .exec<{
      notice_id: string;
      kind: GroupNoticeView["kind"];
      reason: string;
      expires_at: string | null;
      appealable: number;
      channel_id: string | null;
      seq: number | null;
      created_at: string;
    }>(
      `SELECT notice_id, kind, reason, expires_at, appealable, channel_id, seq, created_at
       FROM group_member_notices WHERE user_id = ? ORDER BY created_at DESC, notice_id DESC LIMIT 20`,
      userId,
    )
    .toArray()
    .map((row) => ({
      noticeId: row.notice_id,
      kind: row.kind,
      reason: row.reason,
      expiresAt: row.expires_at,
      appealable: row.appealable === 1,
      channelId: row.channel_id,
      seq: row.seq,
      createdAt: row.created_at,
    }));
}

/** 群视图：私密群对非成员与不存在同答 null。只列读者能看到的频道；被封禁者只拿到群名与封禁标记。 */
export function groupViewFor(
  storage: ChannelStorage,
  userId: string | null,
  nowMs: number = Date.now(),
): GroupAuthorityView | null {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return null;
  const role = userId === null ? null : groupMemberRole(storage, userId);
  if (role === null && profile.visibility !== "public") {
    // 被移出私密群的人仍能读到群名与自己的处置通知（否则「被处置者收到通知」对私密群失效）；
    // 没有通知的非成员照旧与「群不存在」同答 null（不泄露存在性）。
    const notices = noticesForView(storage, userId);
    if (notices.length === 0) return null;
    return {
      groupId: profile.group_id,
      name: profile.name,
      description: profile.description ?? null,
      iconUrl: groupIconPath(profile.group_id, profile.icon_id ?? null),
      origin: profile.origin,
      visibility: profile.visibility,
      memberCount: profile.member_count,
      archived: profile.archived_at !== null,
      official: profile.official === 1,
      scam: profile.scam === 1,
      impersonation: profile.impersonation === 1,
      myRole: null,
      approvalRequired: profile.approval_required === 1,
      banned: userId !== null && groupIsBanned(storage, userId),
      timedOutUntil: null,
      channels: [],
      autoTemplate: autoTemplateOf(profile),
      notices,
      movedToGroupId: profile.redirect_group_id ?? null,
      movedToName: profile.redirect_name ?? null,
    };
  }
  const timedOutUntil = groupMemberTimedOutUntil(storage, userId, nowMs);
  if (userId !== null && groupIsBanned(storage, userId)) {
    return {
      groupId: profile.group_id,
      name: profile.name,
      description: profile.description ?? null,
      iconUrl: groupIconPath(profile.group_id, profile.icon_id ?? null),
      origin: profile.origin,
      visibility: profile.visibility,
      memberCount: profile.member_count,
      archived: profile.archived_at !== null,
      official: profile.official === 1,
      scam: profile.scam === 1,
      impersonation: profile.impersonation === 1,
      myRole: null,
      approvalRequired: profile.approval_required === 1,
      banned: true,
      timedOutUntil: null,
      channels: [],
      autoTemplate: autoTemplateOf(profile),
      notices: noticesForView(storage, userId),
      movedToGroupId: profile.redirect_group_id ?? null,
      movedToName: profile.redirect_name ?? null,
    };
  }
  const reader = groupReaderOf(storage, userId);
  if (reader === null) return null;
  const socialSuspended = groupMemberSocialSuspended(storage, userId);
  return {
    groupId: profile.group_id,
    name: profile.name,
    description: profile.description ?? null,
    iconUrl: groupIconPath(profile.group_id, profile.icon_id ?? null),
    origin: profile.origin,
    visibility: profile.visibility,
    memberCount: profile.member_count,
    archived: profile.archived_at !== null,
    official: profile.official === 1,
    scam: profile.scam === 1,
    impersonation: profile.impersonation === 1,
    myRole: reader.kind === "member" ? reader.role : null,
    approvalRequired: profile.approval_required === 1,
    banned: false,
    timedOutUntil,
    channels: readGroupChannels(storage).filter((channel) =>
      canReadGroupChannel(reader, channel.audience),
    ),
    autoTemplate: autoTemplateOf(profile),
    notices: noticesForView(storage, userId),
    movedToGroupId: profile.redirect_group_id ?? null,
    movedToName: profile.redirect_name ?? null,
    ...(socialSuspended === undefined ? {} : { socialSuspended }),
    raid: reader.kind === "member" && isGroupStaff(reader.role) ? raidViewOf(storage, nowMs) : null,
  };
}

/** 防突袭现状（只给 staff，SIGLA-2331）：没开 / 已过期 = null。 */
function raidViewOf(storage: ChannelStorage, nowMs: number): GroupRaidView | null {
  const raid = readGroupRaidState(storage, nowMs);
  if (!raid.active || raid.untilMs === null) return null;
  return { until: new Date(raid.untilMs).toISOString(), auto: raid.auto };
}

/** 读者能看到的各频道最新序号（hello 帧与补拉的对照基准）。 */
export function groupHeadsFor(storage: ChannelStorage, reader: GroupReader): GroupChannelHead[] {
  return readGroupChannels(storage)
    .filter((channel) => canReadGroupChannel(reader, channel.audience))
    .map((channel) => ({ channelId: channel.channelId, lastSeq: channel.lastSeq }));
}

/** 「最近活跃」写回目录的节流（ADR-0279 §4：每 60 秒至多一次）。 */
export const GROUP_ACTIVITY_PROJECTION_INTERVAL_MS = 60_000;

/** 消息活动的小时桶宽度（ADR-0284 §5：24 个小时桶）。 */
const GROUP_ACTIVITY_BUCKET_MS = 60 * 60 * 1000;

function activityBucketOf(nowMs: number): number {
  // 时间分桶不是金融取整：用截断而不是 Math.floor / round（金融算术闸禁那几个）。
  return Math.trunc(nowMs / GROUP_ACTIVITY_BUCKET_MS);
}

/**
 * 记一条消息进当前小时桶（与消息落库同一事务），并清掉 24 小时前的桶。
 * 桶只数「发了消息」：编辑 / 撤回 / 表情不改这个信号。
 */
export function recordGroupMessageActivity(storage: ChannelStorage, nowMs: number): void {
  const bucket = activityBucketOf(nowMs);
  storage.sql.exec(
    `INSERT INTO group_message_activity (hour_bucket, message_count) VALUES (?, 1)
     ON CONFLICT (hour_bucket) DO UPDATE SET message_count = message_count + 1`,
    bucket,
  );
  storage.sql.exec("DELETE FROM group_message_activity WHERE hour_bucket < ?", bucket - 24);
}

/** 近 24 个小时桶的消息总数（目录投影用）。 */
export function groupMessages24h(storage: ChannelStorage, nowMs: number): number {
  const bucket = activityBucketOf(nowMs);
  return storage.sql
    .exec<{ n: number }>(
      "SELECT COALESCE(SUM(message_count), 0) AS n FROM group_message_activity WHERE hour_bucket >= ?",
      bucket - 23,
    )
    .one().n;
}

/** 发消息后记活跃时间；距上次写回目录满 60 秒才再排一次目录投影。调用方负责事务。 */
export function noteGroupActivity(storage: ChannelStorage, now: string, nowMs: number): void {
  // 小时桶每条都记（排序信号），目录投影仍按 §4 的 60 秒节流。
  recordGroupMessageActivity(storage, nowMs);
  storage.sql.exec("UPDATE group_profile SET last_active_at = ?", now);
  const profile = readGroupProfileRow(storage);
  if (profile === null) return;
  if (nowMs - Date.parse(profile.projected_active_at) < GROUP_ACTIVITY_PROJECTION_INTERVAL_MS)
    return;
  storage.sql.exec("UPDATE group_profile SET projected_active_at = ?", now);
  projectDirectory(storage, nowMs);
}
