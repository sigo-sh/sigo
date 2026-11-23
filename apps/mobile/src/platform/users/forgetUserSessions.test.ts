// SIGLA-1631：移除 / 重置钱包时，即使该钱包不是当前活跃身份，也要清它自己的本人资料缓存。
// 本机凭据（canonical + 旧「网络 × 地址」键）的删除归安全存储 adapter：这里只 await 结果并如实上报，
// 不再单列第二条 fire-and-forget 的旧键删除路径。
import { beforeEach, describe, expect, it, vi } from "vitest";

import { userProfileQueryKey } from "@sigla/users/shell";

import { mobileQueryClient } from "../query/mobileQueryClient";
import { forgetUserSessions } from "./forgetUserSessions";
import { mobileUserSession } from "./mobileUserSession";

vi.mock("./mobileUserSession", () => ({
  mobileUserSession: { forgetWallet: vi.fn() },
}));
vi.mock("../query/mobileQueryClient", () => ({
  mobileQueryClient: { removeQueries: vi.fn() },
}));
vi.mock("expo-secure-store", () => ({ deleteItemAsync: vi.fn() }));

const { deleteItemAsync } = await import("expo-secure-store");

const ORIGIN = "https://api.testnet.sigla.pro";
const ADDRESS_A = "0x1111111111111111111111111111111111111111";
const ADDRESS_B = "0x2222222222222222222222222222222222222222";

function keyOf(walletAddress: string, userId: string) {
  return userProfileQueryKey({ apiOrigin: ORIGIN, walletAddress, userId });
}

beforeEach(() => {
  vi.mocked(mobileUserSession.forgetWallet).mockReset().mockResolvedValue(undefined);
  vi.mocked(mobileQueryClient.removeQueries).mockReset();
  vi.mocked(deleteItemAsync).mockReset().mockResolvedValue(undefined);
});

describe("forgetUserSessions", () => {
  it("清该钱包的会话与资料；predicate 只命中这个钱包，不碰其他钱包", async () => {
    await forgetUserSessions(ADDRESS_B);

    expect(mobileUserSession.forgetWallet).toHaveBeenCalledExactlyOnceWith(ADDRESS_B);
    const options = vi.mocked(mobileQueryClient.removeQueries).mock.calls[0]?.[0];
    const predicate = options?.predicate;
    expect(predicate).toBeTypeOf("function");

    const isB = predicate?.({ queryKey: keyOf(ADDRESS_B, "user-b") } as never);
    const isA = predicate?.({ queryKey: keyOf(ADDRESS_A, "user-a") } as never);
    const other = predicate?.({ queryKey: ["perps", "positions", ADDRESS_B] } as never);
    expect(isB).toBe(true);
    expect(isA).toBe(false);
    expect(other).toBe(false);
  });

  it("旧「网络 × 地址」键不再由这里单独删（归安全存储 adapter 的同一次本机清理）", async () => {
    await forgetUserSessions(ADDRESS_B);

    expect(deleteItemAsync).not.toHaveBeenCalled();
  });

  it("本机删除失败 ⇒ 抛错（不谎称已清理）；资料缓存仍按钱包移除", async () => {
    const error = new Error("keychain locked");
    vi.mocked(mobileUserSession.forgetWallet).mockRejectedValue(error);

    await expect(forgetUserSessions(ADDRESS_A)).rejects.toBe(error);
    expect(mobileQueryClient.removeQueries).toHaveBeenCalledOnce();
  });
});
