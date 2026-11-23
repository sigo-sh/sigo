import type { UserId } from "../../domain/social.types";

/** 屏蔽记录端口（SOCIAL_DB `user_blocks`）。 */
export interface BlockRepository {
  has(blockerId: UserId, blockedId: UserId): Promise<boolean>;
  /** 幂等插入；同 batch 删两人之间双向的关注并回退双方计数（同库原子，ADR-0235 决策 2）。 */
  add(blockerId: UserId, blockedId: UserId, now: string): Promise<void>;
  /** 幂等删除。 */
  remove(blockerId: UserId, blockedId: UserId): Promise<void>;
  /** 我屏蔽的人（新 → 旧）；群消息折叠与「我的屏蔽列表」读面用。 */
  list(
    blockerId: UserId,
    limit: number,
  ): Promise<readonly { readonly userId: UserId; readonly createdAt: string }[]>;
}

export interface BlockDependencies {
  readonly blocks: BlockRepository;
}

export class SocialBlockError extends Error {
  readonly code = "SELF_BLOCK";
  constructor() {
    super("SELF_BLOCK");
    this.name = "SocialBlockError";
  }
}

/**
 * 屏蔽状态读写。`change` 缺省 = 只读。读到的永远是**屏蔽者自己**的方向：被屏蔽方看自己对屏蔽者的状态恒为 false，
 * 不泄露被屏蔽。
 *
 * 屏蔽记录、双向关注清理与计数回退由 `blocks.add` 在 SOCIAL_DB 同一 batch 原子提交（SIGLA-1933）。
 */
export async function blockState(
  deps: BlockDependencies,
  userId: UserId,
  targetId: UserId,
  change?: boolean,
  now: number = Date.now(),
) {
  if (change !== undefined) {
    if (userId === targetId) throw new SocialBlockError();
    if (change) {
      await deps.blocks.add(userId, targetId, new Date(now).toISOString());
    } else {
      await deps.blocks.remove(userId, targetId);
    }
  }
  return { userId: targetId, isBlocked: await deps.blocks.has(userId, targetId) };
}

/** 任一方向有屏蔽即 true：follow 创建与后续社交互动的统一判断。 */
export async function isBlockedEitherWay(
  blocks: Pick<BlockRepository, "has">,
  a: UserId,
  b: UserId,
): Promise<boolean> {
  const [forward, backward] = await Promise.all([blocks.has(a, b), blocks.has(b, a)]);
  return forward || backward;
}
