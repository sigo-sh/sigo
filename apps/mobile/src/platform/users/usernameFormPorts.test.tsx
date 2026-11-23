// SIGLA-1632 接线：真实 users headless（React Query mutation + controller）→ UsernameFormPorts。
// 覆盖 409 unavailable / cooldown、401、429 Retry-After、网络 / 5xx 未确认，以及未知写响应
// 之后的真实 GET /me 回读（旧值 / 目标值 / 读失败）。
import { act, createElement, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import {
  UserRuntimeProvider,
  type UserApi,
  type UserProfile,
  type UserSessionRecord,
  type UserSessionStore,
} from "@sigla/users";
import { createUserSessionController, UserApiError, userProfileQueryKey } from "@sigla/users/shell";

import type { UsernameFormPorts } from "../../screens/settings/account/username/username.types";
import { echoRefreshSession } from "./testing/echoRefreshSession";
import {
  currentUsernameReadOf,
  usernameSubmitResultOf,
  useUsernameFormPorts,
} from "./usernameFormPorts";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = Date.parse("2026-10-24T08:00:00.000Z");
const ORIGIN = "https://api.testnet.sigla.pro";
const ADDRESS = "0x1111111111111111111111111111111111111111";
const ADDRESS_B = "0x2222222222222222222222222222222222222222";
const TOKEN = "A".repeat(43);

const SESSION: UserSessionRecord = {
  apiOrigin: ORIGIN,
  refreshToken: TOKEN,
  sessionExpiresAt: new Date(NOW + 30 * 86_400_000).toISOString(),
  userId: "user-a",
  walletAddress: ADDRESS,
};
const SESSION_B: UserSessionRecord = {
  ...SESSION,
  refreshToken: "B".repeat(43),
  userId: "user-b",
  walletAddress: ADDRESS_B,
};

function profileOf(username: string | null): UserProfile {
  return {
    userId: "user-a",
    username,
    displayName: null,
    avatar: { kind: "preset", id: "default" } as const,
    followerCount: 0,
    followingCount: 0,
    bio: null,
    showTradingStats: true,
    discoverable: true,
    walletAddress: ADDRESS,
    createdAt: "2026-10-01T00:00:00.000Z",
    usernameChangeAvailableAt: null,
  };
}

function apiOf(): UserApi {
  return {
    createLoginChallenge: vi.fn(),
    createSession: vi.fn(),
    refreshSession: echoRefreshSession(SESSION, SESSION_B),
    getFollowing: vi.fn(),
    followUser: vi.fn(),
    unfollowUser: vi.fn(),
    getBlock: vi.fn(),
    blockUser: vi.fn(),
    unblockUser: vi.fn(),
    getPublicProfile: vi.fn(),
    findPublicUser: vi.fn(),
    findPublicUserByAddress: vi.fn(),
    searchTraders: vi.fn(),
    listRecommendedTraders: vi.fn(),
    listFollows: vi.fn(),
    getOwnProfile: vi.fn(async () => profileOf("oldname")),
    updateOwnProfile: vi.fn(),
    uploadOwnAvatar: vi.fn(),
    removeOwnAvatar: vi.fn(),
    setOwnUsername: vi.fn(async (_token, username) => profileOf(username)),
    checkUsernameAvailability: vi.fn(async (_token, username) => ({
      username,
      available: true,
    })),
    revokeSession: vi.fn(async () => undefined),
    readFavorites: vi.fn(),
    syncFavorites: vi.fn(),
  };
}

function storeOf(): UserSessionStore {
  return {
    read: async (target) => (target.walletAddress === ADDRESS_B ? SESSION_B : SESSION),
    write: async () => undefined,
    removeIfTokenMatches: async () => true,
    removeAllForWallet: async () => [],
  };
}

function controllerOf(api: UserApi) {
  return createUserSessionController({
    apiForOrigin: () => api,
    store: storeOf(),
    signer: null,
    resolveApiOrigin: () => ORIGIN,
    now: () => NOW,
  });
}

const portsRef: { current: UsernameFormPorts | null } = { current: null };

function PortsProbe() {
  const ports = useUsernameFormPorts();
  useEffect(() => {
    portsRef.current = ports;
  });
  return null;
}

async function mountPorts(client: QueryClient, controller: ReturnType<typeof controllerOf>) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          UserRuntimeProvider,
          { deps: { session: controller } },
          createElement(PortsProbe),
        ),
      ),
    );
  });
  await vi.waitFor(() => expect(portsRef.current).not.toBeNull());
  return renderer;
}

describe("usernameSubmitResultOf（allowlist 语义）", () => {
  it("409 USERNAME_UNAVAILABLE / COOLDOWN、401、429 与未知响应分档", () => {
    expect(
      usernameSubmitResultOf(
        new UserApiError("validation", { serverCode: "USERNAME_UNAVAILABLE" }),
      ),
    ).toEqual({ status: "unavailable" });
    expect(
      usernameSubmitResultOf(
        new UserApiError("validation", {
          serverCode: "USERNAME_COOLDOWN",
          retryAt: "2026-11-05T08:00:00.000Z",
        }),
      ),
    ).toEqual({ status: "cooldown", retryAt: "2026-11-05T08:00:00.000Z" });
    // 冷却却缺 retryAt：不能猜时间，按普通校验失败收口。
    expect(
      usernameSubmitResultOf(new UserApiError("validation", { serverCode: "USERNAME_COOLDOWN" })),
    ).toEqual({ status: "validation" });
    expect(usernameSubmitResultOf(new UserApiError("unauthorized"))).toEqual({
      status: "sessionExpired",
    });
    expect(
      usernameSubmitResultOf(new UserApiError("rate-limited", { retryAfterSeconds: 12 })),
    ).toEqual({ status: "rateLimited", retryAfterSeconds: 12 });
    expect(usernameSubmitResultOf(new UserApiError("rate-limited"))).toEqual({
      status: "rateLimited",
    });
    for (const kind of ["network", "server", "unavailable", "malformed", "unknown"] as const) {
      expect(usernameSubmitResultOf(new UserApiError(kind))).toEqual({ status: "unconfirmed" });
    }
    expect(usernameSubmitResultOf(new Error("boom"))).toEqual({ status: "unconfirmed" });
  });

  it("回读投影：读取失败不冒充未设名，401 单独投影", () => {
    expect(currentUsernameReadOf({ status: "read", profile: profileOf("alice") })).toEqual({
      status: "read",
      username: "alice",
    });
    expect(currentUsernameReadOf({ status: "read", profile: profileOf(null) })).toEqual({
      status: "read",
      username: null,
    });
    expect(currentUsernameReadOf({ status: "failed" })).toEqual({ status: "failed" });
    expect(currentUsernameReadOf({ status: "sessionExpired" })).toEqual({
      status: "sessionExpired",
    });
  });
});

describe("真实 adapter + query：设名 / 改名端口", () => {
  it("未知写响应保持 unconfirmed；回读旧值 / 目标值 / 读失败分别投影，且成功写回同一身份缓存", async () => {
    const api = apiOf();
    api.setOwnUsername = vi.fn(async () => {
      throw new UserApiError("network");
    });
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountPorts(client, controller);

    await expect(portsRef.current?.submit("alice")).resolves.toEqual({ status: "unconfirmed" });
    await expect(portsRef.current?.readCurrentUsername()).resolves.toEqual({
      status: "read",
      username: "oldname",
    });

    api.getOwnProfile = vi.fn(async () => profileOf("alice"));
    await expect(portsRef.current?.readCurrentUsername()).resolves.toEqual({
      status: "read",
      username: "alice",
    });

    api.getOwnProfile = vi.fn(async () => {
      throw new UserApiError("network");
    });
    await expect(portsRef.current?.readCurrentUsername()).resolves.toEqual({ status: "failed" });

    // 正常 200：返回值进入同一身份 query 缓存，key 不含 token。
    api.setOwnUsername = vi.fn(async (_token, username) => profileOf(username));
    await expect(portsRef.current?.submit("alice")).resolves.toEqual({
      status: "saved",
      username: "alice",
    });
    const key = userProfileQueryKey({
      apiOrigin: ORIGIN,
      walletAddress: ADDRESS,
      userId: "user-a",
    });
    expect(client.getQueryData(key)).toMatchObject({ username: "alice" });
    expect(JSON.stringify(key)).not.toContain(TOKEN);
  });

  it("设名关掉公开开关：先写开关、成功后才提交用户名；开关写失败不提交用户名", async () => {
    const api = apiOf();
    const order: string[] = [];
    api.updateOwnProfile = vi.fn(async () => {
      order.push("stats");
      return profileOf(null);
    });
    api.setOwnUsername = vi.fn(async (_token, username) => {
      order.push("username");
      return profileOf(username);
    });
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountPorts(client, controller);

    await expect(portsRef.current?.submit("alice", { showTradingStats: false })).resolves.toEqual({
      status: "saved",
      username: "alice",
    });
    expect(order).toEqual(["stats", "username"]);
    expect(api.updateOwnProfile).toHaveBeenCalledWith(TOKEN, { showTradingStats: false });

    // 默认（开）不多发一次写
    order.length = 0;
    await portsRef.current?.submit("alice");
    expect(order).toEqual(["username"]);

    // 开关写失败 ⇒ 绝不提交用户名（地址不能在选择生效前公开）
    order.length = 0;
    api.updateOwnProfile = vi.fn(async () => {
      throw new UserApiError("network");
    });
    await expect(portsRef.current?.submit("alice", { showTradingStats: false })).resolves.toEqual({
      status: "unconfirmed",
    });
    expect(order).toEqual([]);
  });

  it("旧 A 端口在 controller 已 bind B、React 未重渲染时拒绝，不发任何 HTTP", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountPorts(client, controller);
    const oldPorts = portsRef.current;
    expect(oldPorts).not.toBeNull();

    // 只切 controller 身份，不触发本 probe 的重渲染（模拟 layout 更新前的窗口）。
    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS_B));
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    await expect(oldPorts?.submit("alice")).resolves.toEqual({ status: "unconfirmed" });
    await expect(oldPorts?.checkAvailability("alice")).resolves.toEqual({ status: "failed" });
    await expect(oldPorts?.readCurrentUsername()).resolves.toEqual({ status: "failed" });
    expect(api.setOwnUsername).not.toHaveBeenCalled();
    expect(api.checkUsernameAvailability).not.toHaveBeenCalled();
    expect(api.getOwnProfile).not.toHaveBeenCalled();
  });

  it("旧 A 端口在 A→B→A（同 wallet/user、新 revision）后拒绝，不发 HTTP", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    const oldRevision = controller.snapshot().revision;

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountPorts(client, controller);
    const oldPorts = portsRef.current;

    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS_B));
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS));
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    expect(controller.snapshot().revision).not.toBe(oldRevision);

    await expect(oldPorts?.submit("alice")).resolves.toEqual({ status: "unconfirmed" });
    await expect(oldPorts?.checkAvailability("alice")).resolves.toEqual({ status: "failed" });
    await expect(oldPorts?.readCurrentUsername()).resolves.toEqual({ status: "failed" });
    expect(api.setOwnUsername).not.toHaveBeenCalled();
    expect(api.checkUsernameAvailability).not.toHaveBeenCalled();
    expect(api.getOwnProfile).not.toHaveBeenCalled();
  });

  it("409 冲突 / 429 Retry-After / 401 会话失效都按契约投影", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountPorts(client, controller);

    api.setOwnUsername = vi.fn(async () => {
      throw new UserApiError("validation", { serverCode: "USERNAME_UNAVAILABLE" });
    });
    await expect(portsRef.current?.submit("taken")).resolves.toEqual({ status: "unavailable" });

    api.setOwnUsername = vi.fn(async () => {
      throw new UserApiError("rate-limited", { retryAfterSeconds: 7 });
    });
    await expect(portsRef.current?.submit("alice")).resolves.toEqual({
      status: "rateLimited",
      retryAfterSeconds: 7,
    });

    api.setOwnUsername = vi.fn(async () => {
      throw new UserApiError("unauthorized");
    });
    await expect(portsRef.current?.submit("alice")).resolves.toEqual({
      status: "sessionExpired",
    });
    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      sessionPresent: false,
      signedOutReason: "invalid",
    });
  });
});
