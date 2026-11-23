import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

import {
  profileRetentionClosed,
  userProfileQueryKey,
  type UserProfileIdentity,
} from "../../application/session/userProfileQuery";
import { useUserSession } from "../hooks/useUserSession";

/**
 * 本人资料内存缓存的生命周期（SIGLA-1631 / Q15）——壳在常驻组件里调用，不依赖任何 Profile 页面。
 *
 * 为什么不是 `useUserProfile` 里的 effect：资料页可能已经卸载，而退出 / 401 / 移除钱包
 * 仍会发生；把清理挂在「必须有人正在看资料」的 hook 上，就会留下该身份的资料。
 *
 * 清除判据刻意只认**明确结束**（显式退出 / 明确失效 / 本地过期）与「上一份身份」：
 * - 普通切钱包不删：A→B→A 回来仍可命中同一份内存资料；
 * - 只删上一份身份自己的 key（apiOrigin + wallet + userId），不碰其他钱包的资料；
 * - 兜底只在这份「上一份身份」正是当前绑定身份时生效：A→B→A 绑回 A 而 A 已过期时，
 *   lastIdentity 仍是仍有效的 B，不能借兜底删 B（过期记录由 controller 按记录身份精确通知）；
 * - 会话记录在响应回来前已按 revision 作废，被清掉的资料不会被旧异步响应重建。
 */
export function useUserProfileCacheSync(): void {
  const snapshot = useUserSession();
  const queryClient = useQueryClient();
  const lastIdentity = useRef<UserProfileIdentity | null>(null);
  const { sessionPresent, signedOutReason, apiOrigin, walletAddress, userId } = snapshot;

  useEffect(() => {
    if (sessionPresent && apiOrigin !== null && walletAddress !== null && userId !== null) {
      lastIdentity.current = { apiOrigin, walletAddress, userId };
      return;
    }
    const previous = lastIdentity.current;
    if (previous === null || !profileRetentionClosed(snapshot)) return;
    // 绑定身份已换（含绑回 A 但 A 过期）⇒ 这不是「上一份身份结束」，保留它的资料。
    if (apiOrigin !== previous.apiOrigin || walletAddress !== previous.walletAddress) return;
    queryClient.removeQueries({ queryKey: userProfileQueryKey(previous), exact: true });
    lastIdentity.current = null;
  }, [apiOrigin, queryClient, sessionPresent, signedOutReason, snapshot, userId, walletAddress]);
}
