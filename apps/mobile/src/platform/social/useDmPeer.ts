// 私信对方的展示资料绑定：规则（名字兜底 / 注销判定）在 `@sigla/social` 的 `useDmPeerProfile`，
// 这里只绑本壳的公开资料读源（apiOrigin + 客户端）。
import { useDmPeerProfile } from "@sigla/social";

import { publicUserSource } from "../users/publicUserSource";

export function useDmPeer(userId: string) {
  return useDmPeerProfile(publicUserSource(), userId);
}
