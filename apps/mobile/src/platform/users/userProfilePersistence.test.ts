// SIGLA-1631：本人资料只在本次 App 内存里；落盘 allowlist 不含 users，key 不含 token。
import { describe, expect, it } from "vitest";

import { userProfileQueryKey } from "@sigla/users/shell";

import { PERSISTED_QUERY_KEY_PREFIXES } from "../query/queryPersistPolicy";

describe("本人资料不落盘", () => {
  it("users/me 不在持久化 allowlist；queryKey 只有环境 + 钱包 + userId", () => {
    expect(PERSISTED_QUERY_KEY_PREFIXES).not.toContainEqual(["users", "me"]);
    const key = userProfileQueryKey({
      apiOrigin: "https://api.testnet.sigla.pro",
      walletAddress: "0x1111111111111111111111111111111111111111",
      userId: "user-a",
    });
    expect(key).toEqual([
      "users",
      "me",
      "https://api.testnet.sigla.pro",
      "0x1111111111111111111111111111111111111111",
      "user-a",
    ]);
    expect(key.every((part) => typeof part === "string")).toBe(true);
  });
});
