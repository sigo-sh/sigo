import type { UserId } from "./social.types";

// 社交设置（ADR-0252 §2 / §21）：私信策略、群邀请策略、已读回执与推送预览的封闭枚举与默认值。
// SOCIAL_DB `social_settings` 的 CHECK 与这里逐字一致；无行 = 全默认（同 `user_settings` 的约定）。

/** 私信策略三档，去掉 mutuals：everyone（陌生人可发请求）/ following（仅自己关注的人）/ nobody。 */
export const DM_POLICIES = ["everyone", "following", "nobody"] as const;
export type DmPolicy = (typeof DM_POLICIES)[number];

export const GROUP_INVITE_POLICIES = ["everyone", "following", "nobody"] as const;
export type GroupInvitePolicy = (typeof GROUP_INVITE_POLICIES)[number];

export function isDmPolicy(value: unknown): value is DmPolicy {
  return DM_POLICIES.includes(value as DmPolicy);
}

export function isGroupInvitePolicy(value: unknown): value is GroupInvitePolicy {
  return GROUP_INVITE_POLICIES.includes(value as GroupInvitePolicy);
}

/**
 * 一个用户的社交设置。`dmPolicy` / `groupInvitePolicy` 只在首次判定时生效，收紧不影响已接受的会话；
 * `readReceipts` 对等（自己关掉也看不到别人的）；`dmPushPreview` 关掉后推送只显示「你有一条新私信」。
 */
export interface SocialSettings {
  readonly userId: UserId;
  readonly dmPolicy: DmPolicy;
  readonly readReceipts: boolean;
  readonly dmPushPreview: boolean;
  readonly groupInvitePolicy: GroupInvitePolicy;
  /** 同意社区规则的时刻（App Store 1.2，覆盖私信与群聊，ADR-0282 §8）；NULL = 未同意。 */
  readonly communityTermsAcceptedAt: string | null;
  /** 同意的社区规则版本；与 `communityTermsAcceptedAt` 同生同灭。 */
  readonly communityTermsVersion: number | null;
  /** 运营社交撤权（平台级，ADR-0282 §8）的时刻；非空 = 撤权中（到期见 `socialSuspendedUntil`）。 */
  readonly socialSuspendedAt: string | null;
  /** 撤权到期时刻；NULL = 无期限。到期即自动失效（`isSocialSuspended` 按时刻判，会话 / 群 DO 镜像同样带到期，SIGLA-2345）。 */
  readonly socialSuspendedUntil: string | null;
  /** 最近修改时刻；没有行（读出全默认）时为 NULL。 */
  readonly updatedAt: string | null;
}

export const DEFAULT_SOCIAL_SETTINGS: Omit<SocialSettings, "userId"> = {
  dmPolicy: "everyone",
  readReceipts: true,
  dmPushPreview: true,
  groupInvitePolicy: "everyone",
  communityTermsAcceptedAt: null,
  communityTermsVersion: null,
  socialSuspendedAt: null,
  socialSuspendedUntil: null,
  updatedAt: null,
};

/** 当前社区规则版本。规则改版就加一，未同意新版本的用户须重新同意（已同意私信规则的视为同意 v1）。 */
export const COMMUNITY_TERMS_VERSION = 1;

/** 是否已同意当前版本的社区规则。 */
export function hasAcceptedCommunityTerms(
  settings: Pick<SocialSettings, "communityTermsVersion">,
): boolean {
  return (settings.communityTermsVersion ?? 0) >= COMMUNITY_TERMS_VERSION;
}

/**
 * 此刻是否处于社交撤权中（ADR-0283 §5，SIGLA-2345）：有撤权时刻，且没有到期时刻或到期时刻还没到。
 * 到期不需要任何作业去清：权威（SOCIAL_DB）与镜像（会话 / 群 DO）都按同一口径惰性比较。
 */
export function isSocialSuspended(
  settings: Pick<SocialSettings, "socialSuspendedAt" | "socialSuspendedUntil">,
  nowMs: number = Date.now(),
): boolean {
  return socialSuspensionActive(settings.socialSuspendedAt, settings.socialSuspendedUntil, nowMs);
}

/** 撤权时刻 + 到期时刻 → 此刻是否生效（镜像与权威共用；到期时刻解析不了按无期限算，fail closed）。 */
export function socialSuspensionActive(
  suspendedAt: string | null,
  until: string | null,
  nowMs: number,
): boolean {
  if (suspendedAt === null) return false;
  if (until === null) return true;
  const untilMs = Date.parse(until);
  return !Number.isFinite(untilMs) || untilMs > nowMs;
}

/** 客户端可见 / 可改的设置面（合规字段与时间戳不外露）。 */
export type SocialSettingsView = Pick<
  SocialSettings,
  "dmPolicy" | "readReceipts" | "dmPushPreview" | "groupInvitePolicy"
>;

export function socialSettingsViewOf(settings: SocialSettings): SocialSettingsView {
  return {
    dmPolicy: settings.dmPolicy,
    readReceipts: settings.readReceipts,
    dmPushPreview: settings.dmPushPreview,
    groupInvitePolicy: settings.groupInvitePolicy,
  };
}
