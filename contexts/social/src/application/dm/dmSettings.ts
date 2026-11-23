// 私信侧的设置 / 屏蔽 / 举报账户编排（原先散在 `dmRoutes.ts`）：路由只解析 → 一次调用 → 错误映射。
import type { UserId } from "../../domain/social.types";
import type { SocialSettings } from "../../domain/socialSettings";
import type { BlockRepository } from "../blocks/userBlocks";
import {
  readSocialSettings,
  updateSocialSettings,
  type SocialSettingsStore,
  type SocialSettingsUpdate,
} from "../settings/socialSettings";

export interface DmSettingsDependencies {
  readonly store: SocialSettingsStore;
  /** 该用户参与的全部私信会话 ID（SOCIAL_DB 目录，只读）。 */
  readonly conversationIdsOf: (userId: UserId) => Promise<readonly string[]>;
  /** 把已读回执开关推给一个会话 DO；未绑定会话 DO 的环境不给本端口。 */
  readonly pushReadReceipts?: (
    conversationId: string,
    userId: UserId,
    enabled: boolean,
  ) => Promise<unknown>;
}

/**
 * 改社交设置（ADR-0252 §5 / §21）：只写传入的项并回读。已读回执变了就推给所有私信会话 DO——
 * 「改设置对已有会话回溯生效」。已保存即成功：单个会话推送失败只影响那一屏的实时可见性，下次握手会再对齐。
 */
export async function updateDmSettings(
  deps: DmSettingsDependencies,
  userId: UserId,
  patch: SocialSettingsUpdate,
  nowMs: number,
): Promise<SocialSettings> {
  const before = await readSocialSettings(deps.store, userId);
  const after = await updateSocialSettings(deps.store, userId, patch, nowMs);
  if (
    patch.readReceipts !== undefined &&
    patch.readReceipts !== before.readReceipts &&
    deps.pushReadReceipts !== undefined
  ) {
    const push = deps.pushReadReceipts;
    const ids = await deps.conversationIdsOf(userId);
    await Promise.allSettled(ids.map((id) => push(id, userId, after.readReceipts)));
  }
  return after;
}

/** 我的屏蔽列表（SIGLA-2306）：只回 ID，不泄露对方的视角。 */
export async function listMyBlockedUserIds(
  blocks: Pick<BlockRepository, "list">,
  userId: UserId,
): Promise<UserId[]> {
  return (await blocks.list(userId, 500)).map((block) => block.userId);
}
