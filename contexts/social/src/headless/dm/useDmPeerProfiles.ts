// 一批用户的公开资料（提及候选条 / 成员列表）：`useQueries` 走与 `useDmPeerProfile` 同一份缓存身份，
// 壳拿 `displayName ?? @username` 拼展示名。已注销 / 临时错误都只回 null，不冒充名字。
import { useQueries } from "@tanstack/react-query";

import type { PublicUserProfile, PublicUserSource } from "@sigla/users";
import { publicUserProfileQueryOptions } from "@sigla/users/shell";

export interface DmPeerProfileEntry {
  readonly userId: string;
  readonly user: PublicUserProfile | null;
}

export function useDmPeerProfiles(
  source: PublicUserSource,
  userIds: readonly string[],
): DmPeerProfileEntry[] {
  const queries = useQueries({
    queries: userIds.map((userId) => publicUserProfileQueryOptions(source, userId, userId !== "")),
  });
  return userIds.map((userId, index) => ({
    userId,
    user: queries[index]?.data ?? null,
  }));
}
