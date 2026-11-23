import type { PublicUserCard } from "../../domain/user.types";
import type { UserRepository } from "../../domain/userRepository";
import { publicUserCard } from "../../domain/userRules";

/**
 * 按 ID 批量取公开用户卡片（ADR-0235 决策 11）：social 的成员列表 / 发送者 / 关注列表都经这里，不直读 USER_DB。
 * 结果按输入顺序、去重；查不到的 ID 不出现。
 */
export async function findPublicUserCards(
  repo: UserRepository,
  userIds: readonly string[],
): Promise<readonly PublicUserCard[]> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return [];
  const records = new Map(
    (await repo.findUserCards(unique)).map((record) => [record.userId, record]),
  );
  return unique.flatMap((userId) => {
    const record = records.get(userId);
    return record ? [publicUserCard(record)] : [];
  });
}
