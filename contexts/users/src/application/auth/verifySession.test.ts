import { describe, expect, it, vi } from "vitest";

import type { UserRepository } from "../../domain/userRepository";
import { hashUserSecret, userCredentials } from "../../infrastructure/auth/userCredentials";
import { verifySession } from "./userAuth";

const TOKEN = "A".repeat(43);
const NOW = Date.parse("2026-10-24T08:00:00.000Z");

function repositoryWith(identity: { userId: string; walletAddress: string } | null) {
  const findSessionIdentity = vi.fn(async () => identity);
  return {
    repository: { findSessionIdentity } as unknown as UserRepository,
    findSessionIdentity,
  };
}

describe("verifySession", () => {
  it("有效会话 → 按 token 摘要与当前时刻查库，回所有者键与钱包", async () => {
    const identity = { userId: "u-1", walletAddress: "0x" + "a".repeat(40) };
    const { repository, findSessionIdentity } = repositoryWith(identity);

    await expect(
      verifySession({ repository, credentials: userCredentials }, TOKEN, NOW),
    ).resolves.toEqual(identity);
    expect(findSessionIdentity).toHaveBeenCalledWith(
      await hashUserSecret(TOKEN),
      "2026-10-24T08:00:00.000Z",
    );
  });

  it("库里查不到（不存在 / 过期 / 已撤销）→ null", async () => {
    const { repository } = repositoryWith(null);
    await expect(
      verifySession({ repository, credentials: userCredentials }, TOKEN, NOW),
    ).resolves.toBeNull();
  });

  it.each(["", "short", "A".repeat(44), "A".repeat(42) + "=", "A".repeat(42) + "+"])(
    "形状不对的 token %j 不查库直接 null",
    async (token) => {
      const { repository, findSessionIdentity } = repositoryWith({
        userId: "u-1",
        walletAddress: "0x" + "a".repeat(40),
      });
      await expect(
        verifySession({ repository, credentials: userCredentials }, token, NOW),
      ).resolves.toBeNull();
      expect(findSessionIdentity).not.toHaveBeenCalled();
    },
  );
});
