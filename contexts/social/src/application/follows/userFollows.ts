import type { UserId } from "../../domain/social.types";
import { isBlockedEitherWay, type BlockRepository } from "../blocks/userBlocks";

/** 关注列表方向：`followers` = 关注我的人，`following` = 我关注的人。 */
export type FollowDirection = "followers" | "following";

/** 关注图的一条边（从列表所有者看对端）；同时是 keyset 分页游标的位置（`followedAt` 降序，`peerId` 降序定序）。 */
export interface FollowEdge {
  readonly peerId: UserId;
  readonly followedAt: string;
}

/** `user_social_counters` 的关注计数；无行 = 两项都是 0。 */
export interface FollowCounts {
  readonly followers: number;
  readonly following: number;
}

/** 关注图端口（SOCIAL_DB `user_follows` + `user_social_counters`）。 */
export interface FollowRepository {
  has(followerId: UserId, followeeId: UserId): Promise<boolean>;
  /** 幂等插入，同 batch 双方计数 +1；任一方向有屏蔽时不写（NOT EXISTS，触发器兜底）。 */
  add(followerId: UserId, followeeId: UserId, now: string): Promise<void>;
  /** 幂等删除，同 batch 双方计数 −1。 */
  remove(followerId: UserId, followeeId: UserId): Promise<void>;
  /** `userId` 的关注 / 粉丝边（新 → 旧），从 `after` 之后（不含）取 `limit` 条。 */
  list(
    userId: UserId,
    direction: FollowDirection,
    limit: number,
    after: FollowEdge | null,
  ): Promise<readonly FollowEdge[]>;
  /** 批量读计数；没有计数行的用户不出现在结果里（按 0 算）。 */
  counts(userIds: readonly UserId[]): Promise<ReadonlyMap<UserId, FollowCounts>>;
}

export interface FollowDependencies {
  readonly follows: FollowRepository;
  readonly blocks: Pick<BlockRepository, "has">;
}

export class SocialFollowError extends Error {
  readonly code: "SELF_FOLLOW" | "FOLLOW_UNAVAILABLE";
  constructor(code: "SELF_FOLLOW" | "FOLLOW_UNAVAILABLE") {
    super(code);
    this.code = code;
    this.name = "SocialFollowError";
  }
}

/**
 * 关注状态读写。`change` 缺省 = 只读。参与双方「已命名且未注销」的预检归 users（身份不变量），由调用方先做。
 * 创建关注前查屏蔽（任一方向），被拦时对双方都只回通用 `FOLLOW_UNAVAILABLE`；取消关注永远允许。
 */
export async function followState(
  deps: FollowDependencies,
  userId: UserId,
  targetId: UserId,
  change?: boolean,
  now: number = Date.now(),
) {
  if (change !== undefined) {
    if (userId === targetId) throw new SocialFollowError("SELF_FOLLOW");
    if (change) {
      if (await isBlockedEitherWay(deps.blocks, userId, targetId))
        throw new SocialFollowError("FOLLOW_UNAVAILABLE");
      await deps.follows.add(userId, targetId, new Date(now).toISOString());
    } else {
      await deps.follows.remove(userId, targetId);
    }
  }
  return { userId: targetId, isFollowing: await deps.follows.has(userId, targetId) };
}

/** 一页关注列表最多为补齐被隐藏的对端多读几轮；超过就带游标交还客户端，避免一次请求读穿整张表。 */
const MAX_FILL_ROUNDS = 3;

export interface FollowListPage<T> {
  readonly items: readonly { readonly user: T; readonly followedAt: string }[];
  /** 下一页从这条边之后开始；null = 没有更多。 */
  readonly next: FollowEdge | null;
}

/**
 * 关注 / 粉丝列表一页。`hydrate` 把对端 ID 换成公开资料（users 的读面），查不到的对端（未命名 / 已注销）不出现；
 * 被隐藏的对端会让本页变短，最多补读 {@link MAX_FILL_ROUNDS} 轮。游标落在最后一条**读到的边**上，与是否可见无关。
 */
export async function listFollowPage<T>(
  follows: Pick<FollowRepository, "list">,
  hydrate: (userIds: readonly UserId[]) => Promise<ReadonlyMap<UserId, T>>,
  userId: UserId,
  direction: FollowDirection,
  limit: number,
  cursor: FollowEdge | null,
): Promise<FollowListPage<T>> {
  const items: { user: T; followedAt: string }[] = [];
  let after = cursor;
  for (let round = 0; round < MAX_FILL_ROUNDS; round++) {
    const need = limit - items.length;
    const edges = await follows.list(userId, direction, need + 1, after);
    const window = edges.slice(0, need);
    const users = await hydrate(window.map((edge) => edge.peerId));
    for (const edge of window) {
      const user = users.get(edge.peerId);
      if (user !== undefined) items.push({ user, followedAt: edge.followedAt });
    }
    if (edges.length <= need) return { items, next: null };
    after = window.at(-1) ?? after;
    if (items.length === limit) break;
  }
  return { items, next: after };
}
