// 群频道与角色管理的纯规则（ADR-0278 §5 §6 §9，SIGLA-2308）：权限矩阵与频道名的形状判定都在这里，
// 不碰存储。用例（`application/group/management/groupManagement`）只按这里的结果落库。
//
// 矩阵（v1 固定四级，不做自定义角色）：
//  * admin 及以上：改群资料、增删改频道、管理邀请链接；
//  * admin：任免 moderator；owner：任免 admin、转让、解散；
//  * 高一级才能动低一级：admin 不能改 admin，owner 不能改 owner（转让是另一条通路）；
//  * 运营 / 自动群的 owner 是系统身份，v1 不让用户当这类群的 admin，故用户侧只暴露自建群的管理动作。
import type {
  ChannelAudience,
  ChannelPostPolicy,
  GroupOrigin,
  GroupRole,
} from "../../social.types";
import { groupRoleRank } from "../groupRoles";

/** 每群频道上限（v1 够用，防误点刷屏）。 */
export const GROUP_CHANNEL_LIMIT = 20;
/** 与 `group_channels.name` 的库约束一致。 */
export const GROUP_CHANNEL_NAME_MAX_LENGTH = 40;
/** 管理面板一次读的成员上限（自建群上限 5000，角色管理通常只看顶部）。 */
export const GROUP_MEMBER_LIST_LIMIT = 500;

/** 频道的两个属性（ADR-0278 §6）：受众与发言权。 */
export interface GroupChannelAttributes {
  readonly audience: ChannelAudience;
  readonly postPolicy: ChannelPostPolicy;
}

export const GROUP_CHANNEL_AUDIENCES: readonly ChannelAudience[] = ["members", "staff"];
export const GROUP_CHANNEL_POST_POLICIES: readonly ChannelPostPolicy[] = ["everyone", "staff"];

export function isGroupChannelAudience(value: unknown): value is ChannelAudience {
  return value === "members" || value === "staff";
}

export function isGroupChannelPostPolicy(value: unknown): value is ChannelPostPolicy {
  return value === "everyone" || value === "staff";
}

/** 控制字符：频道名里不允许（保留字处理与群名一致）。 */
// eslint-disable-next-line no-control-regex -- 控制字符就是要挡的输入
const GROUP_CHANNEL_CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

/** 频道名：去首尾空白、折叠内部空白；1–40 字，不含控制字符。非法 = null。 */
export function normalizeGroupChannelName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim().replace(GROUP_CHANNEL_CONTROL_CHARS, "");
  if (name.length === 0) return null;
  return [...name].length > GROUP_CHANNEL_NAME_MAX_LENGTH ? null : name;
}

/** 同名频道（忽略大小写）在同一个群里不能有两条；`exceptChannelId` = 改自己名字时排除自己。 */
export function groupChannelNameTaken(
  channels: readonly { readonly channelId: string; readonly name: string }[],
  name: string,
  exceptChannelId: string | null = null,
): boolean {
  const key = name.toLocaleLowerCase();
  return channels.some(
    (channel) => channel.channelId !== exceptChannelId && channel.name.toLocaleLowerCase() === key,
  );
}

/** 能不能改群资料 / 频道（admin 及以上）。 */
export function canManageGroupSettings(role: GroupRole | null): boolean {
  return role !== null && groupRoleRank(role) >= groupRoleRank("admin");
}

/** 群审核设置：屏蔽词 / 链接白名单 admin 及以上。 */
export function canManageGroupModeration(role: GroupRole | null): boolean {
  return canManageGroupSettings(role);
}

/** 任免的三种目标角色（`member` = 撤掉 moderator / admin）。 */
export type GroupRoleAssignment = "admin" | "moderator" | "member";

export function isGroupRoleAssignment(value: unknown): value is GroupRoleAssignment {
  return value === "admin" || value === "moderator" || value === "member";
}

/**
 * 能不能把 `targetRole` 的成员改成 `nextRole`（ADR-0278 §5）：
 *  * 自己在目标角色之上（admin 不能动 admin，owner 不能动 owner）；
 *  * 自己在目标新角色之上（admin 只能任命 moderator / 撤成 member，owner 才能给 admin）；
 *  * 不能改自己（转让走单独的用例）。
 */
export function canAssignGroupRole(input: {
  readonly actorId: string;
  readonly actorRole: GroupRole | null;
  readonly targetUserId: string;
  readonly targetRole: GroupRole | null;
  readonly nextRole: GroupRoleAssignment;
}): boolean {
  if (input.actorRole === null || input.targetRole === null) return false;
  if (input.actorId === input.targetUserId) return false;
  if (input.targetRole === "owner") return false;
  if (groupRoleRank(input.actorRole) <= groupRoleRank(input.targetRole)) return false;
  return groupRoleRank(input.actorRole) > groupRoleRank(input.nextRole);
}

/** 只有自建群的 owner 能转让（自动群 / 官方群的 owner 是系统身份）。 */
export function canTransferGroupOwnership(role: GroupRole | null, origin: GroupOrigin): boolean {
  return origin === "user" && role === "owner";
}

/** 只有自建群的 owner 能解散；解散 = 归档（只读、退出发现，30 天后删除）。 */
export function canDissolveGroup(role: GroupRole | null, origin: GroupOrigin): boolean {
  return origin === "user" && role === "owner";
}

/** 频道更新的形状判定：默认频道不可删、受众恒 members；其余按属性白名单。 */
export type GroupChannelDenial =
  | "FORBIDDEN"
  | "BAD_REQUEST"
  | "CHANNEL_NOT_FOUND"
  | "CHANNEL_LIMIT"
  | "CHANNEL_NAME_TAKEN"
  | "DEFAULT_CHANNEL_IMMUTABLE"
  | "INVALID_CHANNEL_NAME"
  | "INVALID_GROUP_NAME"
  | "MEMBER_NOT_FOUND"
  | "PROTECTED_GROUP_NAME"
  | "INVALID_DESCRIPTION";
