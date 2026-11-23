import { readFollowCounts } from "@sigla/social/server";
import type { FollowCountSource } from "@sigla/users/server";

import type { Env } from "../../bindings";

/**
 * users 资料读面的关注计数（SIGLA-1933）：读 SOCIAL_DB `user_social_counters`。
 * 库未绑定（mainnet 建库前）时关注路由本就 503，不可能有关注：计数恒 0，资料读面不因此不可用。
 */
export function followCountSource(env: Pick<Env, "SOCIAL_DB">): FollowCountSource {
  const database = env.SOCIAL_DB;
  return {
    countsOf: (userIds) =>
      database === undefined || userIds.length === 0
        ? Promise.resolve(new Map())
        : readFollowCounts(database.withSession("first-primary"), userIds),
  };
}
