// 运营台自动群配置的群 DO 侧用例（ADR-0280 §3 §6、ADR-0282 §2、ADR-0283 §5，SIGLA-2314）。
// 模板单群覆盖 / 合并跳转 / 任命 moderator / 建官方群都跑在群 DO 的 SQLite 上，审计写群治理审计；
// 平台词表与白名单在连接时注入本表，发送路径同步读（零网络 I/O）。
import {
  autoGroupFieldSliceOf,
  autoGroupOverriddenFieldIds,
  autoGroupTemplateFieldOf,
  parseAutoGroupOverrides,
  setAutoGroupOverrideField,
  type AutoGroupTemplate,
  type AutoGroupTemplateError,
} from "../../../domain/group/autoGroupTemplate";
import { normalizeGroupDescription, normalizeGroupName } from "../../../domain/group/groupIdentity";
import type { GroupModerationActor } from "../../../domain/group/groupModeration";
import type { GroupModerationConfig } from "../../../domain/group/groupSendRules";
import {
  groupChannelNameTaken,
  normalizeGroupChannelName,
} from "../../../domain/group/management/groupManagement";
import type { GroupRole } from "../../../domain/social.types";
import { GROUP_SYSTEM_SENDER_ID } from "../../../domain/value-objects/groupProtocol";
import type { ChannelStorage } from "../../../infrastructure/sqlite/sqlStorage";
import {
  projectGroupDirectory,
  projectGroupMembership,
  readGroupProfileRow,
} from "../groupAuthority";
import { groupEffectiveAutoTemplate } from "../groupSendState";
import {
  readGroupGovernanceAudit,
  writeGroupGovernanceAudit,
  type GroupGovernanceAuditView,
} from "./groupGovernanceStore";

export type GroupConfigErrorCode =
  | "FORBIDDEN"
  | "GROUP_NOT_FOUND"
  | "BAD_REQUEST"
  | "NOT_AUTO_GROUP"
  | "INVALID_CHANNEL_NAME"
  | "INVALID_RULES"
  | "INVALID_MODERATION"
  | "MEMBER_NOT_FOUND"
  | "INVALID_GROUP_NAME"
  | "INVALID_DESCRIPTION"
  | "INVALID_CHANNELS"
  | AutoGroupTemplateError;

export type GroupConfigOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: GroupConfigErrorCode };

function operatorCheck(actor: GroupModerationActor): boolean {
  return actor.kind === "operator";
}

export interface GroupAutoConfigView {
  readonly templateKind: "asset" | "outcome" | null;
  readonly overridesJson: string | null;
  readonly redirectGroupId: string | null;
  readonly redirectName: string | null;
  readonly official: boolean;
  readonly origin: "asset" | "outcome" | "user";
}

/** 运营台读群配置（与 `opsDetail` 分开：模板覆盖 / 合并目标只给配置面板）。 */
export function readGroupAutoConfig(storage: ChannelStorage): GroupAutoConfigView | null {
  const profile = readGroupProfileRow(storage);
  if (profile === null) return null;
  return {
    templateKind: profile.template_kind,
    overridesJson: profile.template_overrides_json,
    redirectGroupId: profile.redirect_group_id ?? null,
    redirectName: profile.redirect_name ?? null,
    official: profile.official === 1,
    origin: profile.origin,
  };
}

/** 落地时一次性用的三个字段：覆盖 / 清除时直接改本群对应频道（「Takes effect in this group right away」）。 */
function applyChannelField(
  storage: ChannelStorage,
  fieldId: string,
  value: AutoGroupTemplate,
): void {
  if (fieldId === "defaultChannelName")
    storage.sql.exec(
      "UPDATE group_channels SET name = ? WHERE is_default = 1",
      value.defaultChannelName,
    );
  else if (fieldId === "staffChannelName")
    storage.sql.exec(
      `UPDATE group_channels SET name = ? WHERE channel_id = (
         SELECT channel_id FROM group_channels WHERE audience = 'staff' ORDER BY position LIMIT 1)`,
      value.staffChannelName,
    );
  else if (fieldId === "defaultSlowModeSeconds")
    storage.sql.exec(
      "UPDATE group_channels SET slow_mode_seconds = ? WHERE is_default = 1",
      value.moderation.defaultSlowModeSeconds,
    );
}

/**
 * 模板单群覆盖改一个字段（运营台 Overrides 页签，ADR-0280 §6，SIGLA-2346）：`value = null` 清回模板，
 * 否则是该字段全部组成键的取值。审计写「Override: 字段 从 → 到」（`change_json`），返回覆盖后的字段清单供 D1 投影。
 */
export function setGroupTemplateOverride(
  storage: ChannelStorage,
  input: {
    readonly actor: GroupModerationActor;
    readonly field: string;
    readonly value: unknown;
    readonly note: string;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupConfigOutcome<{
  readonly templateKind: "asset" | "outcome";
  readonly overriddenFields: readonly string[];
}> {
  if (!operatorCheck(input.actor)) return { ok: false, error: "FORBIDDEN" };
  const profile = readGroupProfileRow(storage);
  if (profile === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  const templateKind = profile.template_kind;
  if (templateKind === null) return { ok: false, error: "NOT_AUTO_GROUP" };
  if (profile.archived_at !== null) return { ok: false, error: "BAD_REQUEST" };
  const field = autoGroupTemplateFieldOf(input.field);
  if (field === null) return { ok: false, error: "BAD_REQUEST" };
  const current = parseAutoGroupOverrides(profile.template_overrides_json);
  const next = setAutoGroupOverrideField(current, input.field, input.value);
  if (!next.ok)
    return { ok: false, error: next.error === "UNKNOWN_FIELD" ? "BAD_REQUEST" : next.error };
  const before = autoGroupFieldSliceOf(field, current);
  const after = autoGroupFieldSliceOf(field, next.overrides);
  const overridesJson =
    Object.keys(next.overrides).length === 0 ? null : JSON.stringify(next.overrides);
  return storage.transactionSync(
    (): GroupConfigOutcome<{
      templateKind: "asset" | "outcome";
      overriddenFields: readonly string[];
    }> => {
      storage.sql.exec(
        "UPDATE group_profile SET template_overrides_json = ? WHERE id = 1",
        overridesJson,
      );
      const effective = groupEffectiveAutoTemplate(storage);
      if (effective !== null) applyChannelField(storage, input.field, effective);
      writeGroupGovernanceAudit(storage, {
        action: "group_config",
        actor: input.actor,
        targetUserId: null,
        channelId: null,
        seq: null,
        messageId: null,
        reason: "other",
        detail: input.note,
        expiresAt: null,
        messageSnapshot: null,
        change: {
          kind: "override",
          field: input.field,
          from: before === null ? null : JSON.stringify(before),
          to: after === null ? null : JSON.stringify(after),
        },
        now: input.now,
      });
      projectGroupDirectory(storage, input.nowMs);
      return {
        ok: true,
        value: { templateKind, overriddenFields: autoGroupOverriddenFieldIds(next.overrides) },
      };
    },
  );
}

/** 合并 A → B：A 归档只读、群头「已迁至 B」跳转；成员 / 历史不搬（ADR-0280 §3）。 */
export function setGroupRedirect(
  storage: ChannelStorage,
  input: {
    readonly actor: GroupModerationActor;
    readonly targetGroupId: string;
    readonly targetName: string;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupConfigOutcome<{ readonly redirectGroupId: string; readonly archivedAt: string }> {
  if (!operatorCheck(input.actor)) return { ok: false, error: "FORBIDDEN" };
  const profile = readGroupProfileRow(storage);
  if (profile === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  if (profile.group_id === input.targetGroupId) return { ok: false, error: "BAD_REQUEST" };
  return storage.transactionSync(
    (): GroupConfigOutcome<{
      redirectGroupId: string;
      archivedAt: string;
    }> => {
      const archivedAt = profile.archived_at ?? input.now;
      storage.sql.exec(
        `UPDATE group_profile SET redirect_group_id = ?, redirect_name = ?,
         archived_at = COALESCE(archived_at, ?), untradable_since = NULL WHERE id = 1`,
        input.targetGroupId,
        input.targetName,
        archivedAt,
      );
      writeGroupGovernanceAudit(storage, {
        action: "group_merge",
        actor: input.actor,
        targetUserId: null,
        channelId: null,
        seq: null,
        messageId: null,
        reason: "other",
        detail: `merged into ${input.targetGroupId}`,
        expiresAt: null,
        messageSnapshot: null,
        now: input.now,
      });
      projectGroupDirectory(storage, input.nowMs);
      return { ok: true, value: { redirectGroupId: input.targetGroupId, archivedAt } };
    },
  );
}

/** 任命 / 撤销自动群 moderator（真实成员行；ADR-0280 §6）。 */
export function setGroupModerator(
  storage: ChannelStorage,
  input: {
    readonly actor: GroupModerationActor;
    readonly targetUserId: string;
    readonly role: GroupRole;
    /** 操作人的备注（ADR-0283 §7：写操作一律必填，SIGLA-2345）。 */
    readonly note?: string | null;
    readonly now: string;
    readonly nowMs: number;
  },
): GroupConfigOutcome<{ readonly role: GroupRole }> {
  if (!operatorCheck(input.actor)) return { ok: false, error: "FORBIDDEN" };
  const profile = readGroupProfileRow(storage);
  if (profile === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  // 自动群与官方群可任命（ADR-0278 §5）；自建群的角色归群主，运营不接管（ADR-0282 §4）。
  if (profile.template_kind === null && !isOfficialGroupProfile(profile))
    return { ok: false, error: "NOT_AUTO_GROUP" };
  if (profile.archived_at !== null) return { ok: false, error: "BAD_REQUEST" };
  const member = storage.sql
    .exec<{ user_id: string; role: GroupRole }>(
      "SELECT user_id, role FROM group_members WHERE user_id = ?",
      input.targetUserId,
    )
    .toArray()[0];
  if (member === undefined) return { ok: false, error: "MEMBER_NOT_FOUND" };
  // 运营只在 member ⇄ moderator 之间切；不碰群里更高的角色。
  if (member.role !== "member" && member.role !== "moderator")
    return { ok: false, error: "BAD_REQUEST" };
  if (input.role !== "member" && input.role !== "moderator")
    return { ok: false, error: "BAD_REQUEST" };
  return storage.transactionSync((): GroupConfigOutcome<{ role: GroupRole }> => {
    storage.sql.exec(
      "UPDATE group_members SET role = ? WHERE user_id = ?",
      input.role,
      input.targetUserId,
    );
    writeGroupGovernanceAudit(storage, {
      action: "group_moderator",
      actor: input.actor,
      targetUserId: input.targetUserId,
      channelId: null,
      seq: null,
      messageId: null,
      reason: "other",
      detail: input.note ?? null,
      expiresAt: null,
      messageSnapshot: null,
      change: { kind: "role", role: input.role },
      now: input.now,
    });
    projectGroupMembership(storage, input.targetUserId, input.nowMs);
    return { ok: true, value: { role: input.role } };
  });
}

/** 运营建的官方群（ADR-0278 §2，2317 第 2 批裁决 1）：origin = user + owner = Sigla 系统身份。 */
export function isOfficialGroupProfile(profile: {
  readonly origin: string;
  readonly owner_id: string | null;
}): boolean {
  return profile.origin === "user" && profile.owner_id === GROUP_SYSTEM_SENDER_ID;
}

/** 官方群的初始频道（默认频道之外另加的；ADR-0278 §6：受众 members / staff，发言 everyone / staff）。 */
export interface OfficialGroupChannelInput {
  readonly channelId: string;
  readonly name: string;
  readonly audience: "members" | "staff";
  readonly postPolicy: "everyone" | "staff";
}

/** 默认频道之外最多再建几个（群频道上限 20，留余量给之后加）。 */
export const OFFICIAL_GROUP_INITIAL_CHANNEL_LIMIT = 10;

export interface CreateOfficialGroupInput {
  readonly groupId: string;
  readonly defaultChannelId: string;
  readonly defaultChannelName: string;
  readonly channels: readonly OfficialGroupChannelInput[];
  readonly name: string;
  readonly description: string | null;
  readonly visibility: "public" | "private";
  /** 私密群的邀请链接是否需要 admin 审批（公开群恒 false）。 */
  readonly approvalRequired: boolean;
  /** 审核配置：官方群不挂模板，建群时写定。 */
  readonly moderation: GroupModerationConfig;
  readonly actor: GroupModerationActor;
  readonly now: string;
  readonly nowMs: number;
}

/**
 * 运营建官方群（ADR-0278 §2 §6，SIGLA-2346）：origin = user + official 标识、owner = 系统身份（不插成员行）；
 * 没有群键、没有模板与 Overrides。资料 = 群名（不过保护词，ADR-0284 §5）+ 简介 + 可见性；频道 = 默认频道（恒在、
 * 受众全体成员）+ 弹窗里加的频道。首批 moderator 不在这里，建完到群详情任命。图标另走上传接口。
 */
export function createOfficialGroup(
  storage: ChannelStorage,
  input: CreateOfficialGroupInput,
): GroupConfigOutcome<{ readonly groupId: string; readonly defaultChannelId: string }> {
  if (!operatorCheck(input.actor)) return { ok: false, error: "FORBIDDEN" };
  const name = normalizeGroupName(input.name);
  if (name === null) return { ok: false, error: "INVALID_GROUP_NAME" };
  const description = normalizeGroupDescription(input.description);
  if (!description.ok) return { ok: false, error: "INVALID_DESCRIPTION" };
  const defaultChannelName = normalizeGroupChannelName(input.defaultChannelName);
  if (defaultChannelName === null) return { ok: false, error: "INVALID_CHANNELS" };
  if (input.channels.length > OFFICIAL_GROUP_INITIAL_CHANNEL_LIMIT)
    return { ok: false, error: "INVALID_CHANNELS" };
  const channels: OfficialGroupChannelInput[] = [
    {
      channelId: input.defaultChannelId,
      name: defaultChannelName,
      audience: "members",
      postPolicy: "everyone",
    },
  ];
  for (const channel of input.channels) {
    const channelName = normalizeGroupChannelName(channel.name);
    if (channelName === null || groupChannelNameTaken(channels, channelName))
      return { ok: false, error: "INVALID_CHANNELS" };
    channels.push({ ...channel, name: channelName });
  }
  return storage.transactionSync(
    (): GroupConfigOutcome<{
      groupId: string;
      defaultChannelId: string;
    }> => {
      if (readGroupProfileRow(storage) !== null) return { ok: false, error: "BAD_REQUEST" };
      storage.sql.exec(
        `INSERT INTO group_profile (id, group_id, name, origin, visibility, owner_id, member_count,
         last_active_at, projected_active_at, created_at, official, moderation_json, description,
         approval_required)
       VALUES (1, ?, ?, 'user', ?, ?, 0, ?, ?, ?, 1, ?, ?, ?)`,
        input.groupId,
        name,
        input.visibility,
        // owner = Sigla 运营系统身份（不插成员行；库约束要求 origin = user 时 owner 非空）。
        GROUP_SYSTEM_SENDER_ID,
        input.now,
        input.now,
        input.now,
        JSON.stringify(input.moderation),
        description.description,
        input.visibility === "private" && input.approvalRequired ? 1 : 0,
      );
      channels.forEach((channel, position) => {
        storage.sql.exec(
          `INSERT INTO group_channels (channel_id, name, audience, post_policy, is_default, position, created_at, slow_mode_seconds)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          channel.channelId,
          channel.name,
          channel.audience,
          channel.postPolicy,
          position === 0 ? 1 : 0,
          position,
          input.now,
          position === 0 ? input.moderation.defaultSlowModeSeconds : 0,
        );
      });
      writeGroupGovernanceAudit(storage, {
        action: "group_config",
        actor: input.actor,
        targetUserId: null,
        channelId: null,
        seq: null,
        messageId: null,
        reason: "other",
        detail: "official group created",
        expiresAt: null,
        messageSnapshot: null,
        now: input.now,
      });
      projectGroupDirectory(storage, input.nowMs);
      return {
        ok: true,
        value: { groupId: input.groupId, defaultChannelId: input.defaultChannelId },
      };
    },
  );
}

/** 运营给官方群设图标（R2 对象已由壳写好；返回旧图标 ID 供壳删除）。只限官方群。 */
export function setOfficialGroupIcon(
  storage: ChannelStorage,
  input: { readonly actor: GroupModerationActor; readonly iconId: string; readonly nowMs: number },
): GroupConfigOutcome<{ readonly previousIconId: string | null }> {
  if (!operatorCheck(input.actor)) return { ok: false, error: "FORBIDDEN" };
  const profile = readGroupProfileRow(storage);
  if (profile === null) return { ok: false, error: "GROUP_NOT_FOUND" };
  if (!isOfficialGroupProfile(profile)) return { ok: false, error: "BAD_REQUEST" };
  const previousIconId = profile.icon_id ?? null;
  storage.sql.exec("UPDATE group_profile SET icon_id = ? WHERE id = 1", input.iconId);
  projectGroupDirectory(storage, input.nowMs);
  return { ok: true, value: { previousIconId } };
}

/**
 * 连接群时注入平台词表 / 白名单与自动群模板当前版本（SIGLA-2314 / 2346）：已在线连接要重连才识别新版本。
 * `templateJson` = `{version, body}`；非自动群传 null（不覆盖已有值）。
 */
export function configureGroupPlatform(
  storage: ChannelStorage,
  input: {
    readonly blockedTermsJson: string;
    readonly linkHostsJson: string;
    readonly version: number;
    readonly templateJson?: string | null;
    readonly now: string;
  },
): void {
  storage.sql.exec(
    `INSERT INTO group_platform_config (id, blocked_terms_json, link_hosts_json, version, updated_at, template_json)
     VALUES (1, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET blocked_terms_json = excluded.blocked_terms_json,
       link_hosts_json = excluded.link_hosts_json, version = excluded.version,
       updated_at = excluded.updated_at,
       template_json = COALESCE(excluded.template_json, group_platform_config.template_json)`,
    input.blockedTermsJson,
    input.linkHostsJson,
    input.version,
    input.now,
    input.templateJson ?? null,
  );
}

/** 配置变更的群审计（供运营台详情复用同一份审计读取）。 */
export function readGroupConfigAudit(
  storage: ChannelStorage,
  limit = 50,
): readonly GroupGovernanceAuditView[] {
  const actions = new Set(["group_config", "group_merge", "group_moderator"]);
  return readGroupGovernanceAudit(storage, limit).filter((entry) => actions.has(entry.action));
}

/** 生成官方群 / 频道 / 群规消息的 ID（调用方注入 ULID 生成器，便于测试）。 */
