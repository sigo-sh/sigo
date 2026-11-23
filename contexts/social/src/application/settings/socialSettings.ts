import type { UserId } from "../../domain/social.types";
import {
  COMMUNITY_TERMS_VERSION,
  DEFAULT_SOCIAL_SETTINGS,
  hasAcceptedCommunityTerms,
  isDmPolicy,
  isGroupInvitePolicy,
  isSocialSuspended,
  type DmPolicy,
  type GroupInvitePolicy,
  type SocialSettings,
} from "../../domain/socialSettings";

/**
 * 设置写入的列。前四项是用户可改的；其余（社区规则同意 / 社交撤权）只由合规流程写，
 * 客户端 PATCH 的 zod 形状里没有它们（SIGLA-2147）。
 */
export interface SocialSettingsUpdate {
  readonly dmPolicy?: DmPolicy;
  readonly groupInvitePolicy?: GroupInvitePolicy;
  readonly readReceipts?: boolean;
  readonly dmPushPreview?: boolean;
  readonly communityTerms?: { readonly acceptedAt: string; readonly version: number };
  readonly socialSuspension?: { readonly at: string; readonly until: string | null } | null;
}

/** SOCIAL_DB `social_settings` 的端口：无行返回 null，由用例合并默认值（无行 = 全默认）。 */
export interface SocialSettingsStore {
  load(userId: UserId): Promise<SocialSettings | null>;
  /** 只写 update 里出现的列；无行时其余列取库默认值。 */
  save(userId: UserId, update: SocialSettingsUpdate, now: string): Promise<void>;
}

export class SocialSettingsError extends Error {
  readonly code = "INVALID_SOCIAL_SETTINGS";
  constructor(field: string) {
    super(`INVALID_SOCIAL_SETTINGS:${field}`);
    this.name = "SocialSettingsError";
  }
}

export async function readSocialSettings(
  store: Pick<SocialSettingsStore, "load">,
  userId: UserId,
): Promise<SocialSettings> {
  return (await store.load(userId)) ?? { userId, ...DEFAULT_SOCIAL_SETTINGS };
}

/**
 * 改社交设置并回读。非法枚举在写库前拒绝（库 CHECK 兜底）。
 * 空更新不落行：没有行仍保持「全默认」，不因一次空 patch 产生一行。
 */
export async function updateSocialSettings(
  store: SocialSettingsStore,
  userId: UserId,
  update: SocialSettingsUpdate,
  now: number = Date.now(),
): Promise<SocialSettings> {
  if (update.dmPolicy !== undefined && !isDmPolicy(update.dmPolicy))
    throw new SocialSettingsError("dmPolicy");
  if (update.groupInvitePolicy !== undefined && !isGroupInvitePolicy(update.groupInvitePolicy))
    throw new SocialSettingsError("groupInvitePolicy");
  if (Object.values(update).some((value) => value !== undefined))
    await store.save(userId, update, new Date(now).toISOString());
  return readSocialSettings(store, userId);
}

/**
 * 同意社区规则（App Store 1.2，ADR-0282 §8；首次私信 / 群里首次发言 / 首次建群前）：幂等，已同意当前版本时保留最早的同意时刻。
 */
export async function acceptCommunityTerms(
  store: SocialSettingsStore,
  userId: UserId,
  now: number = Date.now(),
): Promise<SocialSettings> {
  const current = await readSocialSettings(store, userId);
  if (hasAcceptedCommunityTerms(current)) return current;
  const at = new Date(now).toISOString();
  await store.save(
    userId,
    { communityTerms: { acceptedAt: at, version: COMMUNITY_TERMS_VERSION } },
    at,
  );
  return readSocialSettings(store, userId);
}

/**
 * 运营社交撤权 / 恢复（ADR-0252 §8 → ADR-0282 §8 扩为社交撤权）。`suspended = true` 写撤权时刻与到期时刻
 * （`until = null` 表示无期限，只有运营主管及以上能给），`false` 清空。返回更新后的设置；
 * 调用方负责把镜像推给会话 DO 并断开在线连接。
 */
export async function writeSocialSuspension(
  store: SocialSettingsStore,
  userId: UserId,
  suspended: boolean,
  now: number = Date.now(),
  until: string | null = null,
): Promise<SocialSettings> {
  const current = await readSocialSettings(store, userId);
  // 生效中的撤权不重写（起点与期限保持）；已到期的撤权按「没撤权」算，重新撤权换新的起点与期限（SIGLA-2345）。
  if (suspended && isSocialSuspended(current, now)) return current;
  if (!suspended && current.socialSuspendedAt === null) return current;
  const at = new Date(now).toISOString();
  await store.save(userId, { socialSuspension: suspended ? { at, until } : null }, at);
  return readSocialSettings(store, userId);
}
