import { vi } from "vitest";

import type { UserApi, UserSessionRecord, UserSessionResult } from "@sigla/users";
import { UserApiError } from "@sigla/users/shell";

const FAR = "2099-01-01T00:00:00.000Z";

/**
 * 测试替身：`/auth/refresh` 把记录里的 refresh token 原样当作新的 access / refresh 交回（ADR-0249 之后恢复会话必经刷新）。
 * 这样「存储里的 token」就是「请求里带的 token」，既有用例按 token 断言的写法不用跟着改；不认识的 token ⇒ 401。
 */
export function echoRefreshSession(
  ...records: readonly UserSessionRecord[]
): UserApi["refreshSession"] {
  return vi.fn((refreshToken: string): Promise<UserSessionResult> => {
    const record = records.find((item) => item.refreshToken === refreshToken);
    if (record === undefined)
      return Promise.reject(new UserApiError("unauthorized", { status: 401 }));
    return Promise.resolve({
      accessToken: refreshToken,
      accessTokenExpiresAt: FAR,
      refreshToken,
      sessionExpiresAt: FAR,
      user: {
        userId: record.userId,
        username: null,
        displayName: null,
        avatar: { kind: "preset", id: "default" },
        followerCount: 0,
        followingCount: 0,
        bio: null,
        showTradingStats: true,
        discoverable: true,
        walletAddress: record.walletAddress,
        createdAt: "2026-10-01T00:00:00.000Z",
        usernameChangeAvailableAt: null,
      },
    });
  });
}
