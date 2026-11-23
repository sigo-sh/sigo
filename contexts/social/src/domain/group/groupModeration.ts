// 群内处置的权限矩阵与通知形状（ADR-0278 §5 §8、ADR-0282 §4，SIGLA-2305）。纯函数，不碰存储：
//  * 固定角色梯子：高一级才能处置低一级（moderator 不能禁言 moderator，admin 不能移出 admin）；
//  * 禁言上限按处置者角色：moderator ≤ 7 天，admin / owner / 运营 ≤ 28 天，系统身份 AutoMod 固定 10 分钟；
//  * 用例统一收 `Actor = member | operator | system`：成员按角色，运营可处置任何人，系统只做自动收紧。
import type { GroupRole } from "../social.types";
import type { GroupMessageView } from "../value-objects/groupProtocol";
import { groupRoleRank } from "./groupRoles";

/** 一次处置的动作（ADR-0278 §8 三档 + 删 / 待审 / 慢速）。 */
export const GROUP_MODERATION_ACTIONS = [
  "message_remove",
  "message_hold",
  "message_release",
  "member_timeout",
  // 提前解除禁言（SIGLA-2334）：同禁言门槛（moderator 起、高一级才能动低一级）。
  "member_untimeout",
  "member_kick",
  "member_ban",
  "member_unban",
  "slow_mode",
  // 运营台平台级动作（ADR-0283 §5 §7，SIGLA-2313）：挂 / 摘群标识、取缔 / 撤销取缔。
  // 只有运营能发起（`groupModerationDenial` 对 operator 直接放行），群内角色永远达不到这三个。
  "group_flag",
  "group_ban",
  "group_unban",
  // 运营台自动群配置（ADR-0280 §6，SIGLA-2314）：模板单群覆盖、合并跳转、任命 moderator。
  "group_config",
  "group_merge",
  "group_moderator",
] as const;
export type GroupModerationAction = (typeof GROUP_MODERATION_ACTIONS)[number];

/** 处置原因（举报原因 + AutoMod）。`other` 必须带说明（路由层校验）。 */
export const GROUP_MODERATION_REASONS = [
  "spam",
  "harassment",
  "scam",
  "illegal",
  "impersonation",
  "other",
  "automod",
] as const;
export type GroupModerationReason = (typeof GROUP_MODERATION_REASONS)[number];

export function isGroupModerationReason(value: unknown): value is GroupModerationReason {
  return (
    typeof value === "string" && (GROUP_MODERATION_REASONS as readonly string[]).includes(value)
  );
}

/** 处置者身份（ADR-0278 §8）。运营动作必须带个人身份，审计记具体是谁；系统身份只给 AutoMod。 */
export type GroupModerationActor =
  | { readonly kind: "member"; readonly userId: string; readonly role: GroupRole }
  | {
      readonly kind: "operator";
      /** 发起这次操作的账号（运营台里 = operatorId，运营账号 = persona userId）。 */
      readonly userId: string;
      /** 运营人员的目录 ID（ADR-0283 §7 审计的「谁」）。 */
      readonly operatorId: string;
      /** 经哪个面：运营台（Access 会话）或运营账号（钱包会话，SIGLA-2312）。 */
      readonly via: "console" | "persona";
    }
  | { readonly kind: "system"; readonly userId: "automod" };

/** 每个动作要求的最低角色（运营与系统另算）。 */
const ACTION_MIN_ROLE: Readonly<Record<GroupModerationAction, GroupRole>> = {
  message_remove: "moderator",
  message_hold: "moderator",
  message_release: "moderator",
  member_timeout: "moderator",
  member_untimeout: "moderator",
  member_kick: "admin",
  member_ban: "admin",
  member_unban: "admin",
  slow_mode: "moderator",
  group_flag: "owner",
  group_ban: "owner",
  group_unban: "owner",
  group_config: "owner",
  group_merge: "owner",
  group_moderator: "owner",
};

/** 禁言上限（秒）：moderator ≤ 7 天，admin / owner / 运营 ≤ 28 天（ADR-0282 §4）。 */
export const GROUP_MODERATOR_TIMEOUT_MAX_SECONDS = 7 * 24 * 60 * 60;
export const GROUP_ADMIN_TIMEOUT_MAX_SECONDS = 28 * 24 * 60 * 60;
/** AutoMod 自动禁言时长（ADR-0282 §2：10 分钟）。 */
export const GROUP_AUTOMOD_MUTE_SECONDS = 10 * 60;

/** 这个身份能禁言多久；`null` = 不能禁言。 */
export function groupTimeoutLimitSeconds(actor: GroupModerationActor): number | null {
  if (actor.kind === "system") return GROUP_AUTOMOD_MUTE_SECONDS;
  if (actor.kind === "operator") return GROUP_ADMIN_TIMEOUT_MAX_SECONDS;
  if (groupRoleRank(actor.role) < groupRoleRank("moderator")) return null;
  return actor.role === "moderator"
    ? GROUP_MODERATOR_TIMEOUT_MAX_SECONDS
    : GROUP_ADMIN_TIMEOUT_MAX_SECONDS;
}

/** 处置被拒的原因（HTTP / RPC 共用 `FORBIDDEN` / `BAD_REQUEST`）。 */
export type GroupModerationDenial = "FORBIDDEN" | "BAD_REQUEST" | "MESSAGE_ARCHIVED";

export interface GroupModerationPermissionInput {
  readonly action: GroupModerationAction;
  readonly actor: GroupModerationActor;
  /** 处置对象在本群的角色；`null` = 已不是成员（删消息 / 解封时常见）。 */
  readonly targetRole?: GroupRole | null;
  /** 处置对象本人（防自我处置）。 */
  readonly targetUserId?: string;
  /** 禁言秒数（`member_timeout`）。 */
  readonly durationSeconds?: number;
}

/**
 * 能不能做这个处置：`null` = 允许，否则是拒绝码。判定顺序照 ADR-0278 §5：
 *  * 运营：除自我处置外全允许（可处置任何群、任何人，包括自建群 owner）；
 *  * 系统（AutoMod）：只允许禁言自己触发的对象，时长固定 10 分钟；
 *  * 成员：角色达到动作门槛，且严格高于目标角色（目标已不是成员按最低一级算）。
 */
export function groupModerationDenial(
  input: GroupModerationPermissionInput,
): GroupModerationDenial | null {
  if (input.targetUserId !== undefined && input.targetUserId === input.actor.userId)
    return "FORBIDDEN";
  if (input.actor.kind === "operator") return null;
  if (input.actor.kind === "system") {
    // AutoMod 只做两件事：自动禁言 10 分钟、举报达阈值时自动标待审（ADR-0282 §2 §5）。
    if (input.action === "message_hold") return null;
    if (input.action !== "member_timeout") return "FORBIDDEN";
    if (input.durationSeconds !== undefined && input.durationSeconds !== GROUP_AUTOMOD_MUTE_SECONDS)
      return "BAD_REQUEST";
    return null;
  }
  const rank = groupRoleRank(input.actor.role);
  if (rank < groupRoleRank(ACTION_MIN_ROLE[input.action])) return "FORBIDDEN";
  if (input.targetRole !== undefined && input.targetRole !== null) {
    if (rank <= groupRoleRank(input.targetRole)) return "FORBIDDEN";
  }
  if (input.action === "member_timeout") {
    const limit = groupTimeoutLimitSeconds(input.actor) ?? 0;
    const seconds = input.durationSeconds;
    if (seconds === undefined || !Number.isSafeInteger(seconds) || seconds < 60 || seconds > limit)
      return "BAD_REQUEST";
  }
  return null;
}

/** 禁言到期时刻（ISO）。调用方先用 `groupModerationDenial` 校验过时长。 */
export function groupTimeoutUntil(nowMs: number, seconds: number): string {
  return new Date(nowMs + seconds * 1000).toISOString();
}

/**
 * `held` 消息对非作者的折叠（ADR-0282 §4）：对其他成员 / 访客只显示「此消息待审核」，
 * 正文、卡片、提及、链接、表情、图片全部不下发；作者本人仍看得到原文与标记。
 */
export function foldGroupHeldMessage(
  message: GroupMessageView,
  viewerId: string | null,
): GroupMessageView {
  if (message.moderation !== "held" || viewerId === message.senderId) return message;
  return {
    ...message,
    body: null,
    card: null,
    mentions: [],
    links: [],
    reactions: [],
    // 附件保留占位（大小 / 尺寸），但不给任何可读 URL；会话读按审核状态 404。
    attachments: message.attachments.map((attachment) => ({ ...attachment, url: null })),
  };
}
