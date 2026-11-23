// SIGLA-1633 接线：PATCH /me 的真实 adapter + React Query。
// 响应未知时必须用真实 GET /me 核对**本次主动提交的字段**；旧值 / 读失败保持 unconfirmed，
// 不能伪称保存成功或失败。401 / 429 按契约投影。
import { act, createElement, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import {
  UserRuntimeProvider,
  type ProfileUpdate,
  type UserApi,
  type UserProfile,
  type UserSessionRecord,
  type UserSessionStore,
} from "@sigla/users";
import { createUserSessionController, UserApiError } from "@sigla/users/shell";

import {
  isProfileSaveError,
  profileMatchesUpdate,
  profileSaveErrorOf,
  useProfileEditSave,
} from "./profileSave";
import { echoRefreshSession } from "./testing/echoRefreshSession";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const NOW = Date.parse("2026-10-24T08:00:00.000Z");
const ORIGIN = "https://api.testnet.sigla.pro";
const ADDRESS = "0x1111111111111111111111111111111111111111";
const ADDRESS_B = "0x2222222222222222222222222222222222222222";

const SESSION: UserSessionRecord = {
  apiOrigin: ORIGIN,
  refreshToken: "A".repeat(43),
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

function profileOf(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    userId: "user-a",
    username: "alice",
    displayName: "Alice",
    avatar: { kind: "preset", id: "default" } as const,
    followerCount: 0,
    followingCount: 0,
    bio: null,
    showTradingStats: true,
    discoverable: true,
    walletAddress: ADDRESS,
    createdAt: "2026-10-01T00:00:00.000Z",
    usernameChangeAvailableAt: null,
    ...overrides,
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
    getOwnProfile: vi.fn(async () => profileOf()),
    uploadOwnAvatar: vi.fn(),
    removeOwnAvatar: vi.fn(),
    updateOwnProfile: vi.fn(async (_token, update: ProfileUpdate) =>
      profileOf({
        displayName: update.displayName === undefined ? "Alice" : update.displayName,
      }),
    ),
    setOwnUsername: vi.fn(),
    checkUsernameAvailability: vi.fn(),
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

const saveRef: {
  current: ((update: ProfileUpdate) => Promise<{ displayName: string | null }>) | null;
} = { current: null };

function SaveProbe() {
  const save = useProfileEditSave();
  useEffect(() => {
    saveRef.current = save;
  });
  return null;
}

async function mountSave(client: QueryClient, controller: ReturnType<typeof controllerOf>) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () => {
    renderer.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          UserRuntimeProvider,
          { deps: { session: controller } },
          createElement(SaveProbe),
        ),
      ),
    );
  });
  await vi.waitFor(() => expect(saveRef.current).not.toBeNull());
  return renderer;
}

async function rejectionOf(promise: Promise<unknown> | undefined): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected rejection");
}

describe("profileSaveErrorOf / profileMatchesUpdate", () => {
  it("401 → sessionExpired；429 → rateLimited + Retry-After；400 → failed；网络 / 5xx → unconfirmed", () => {
    expect(profileSaveErrorOf(new UserApiError("unauthorized"))).toMatchObject({
      kind: "sessionExpired",
    });
    expect(
      profileSaveErrorOf(new UserApiError("rate-limited", { retryAfterSeconds: 9 })),
    ).toMatchObject({ kind: "rateLimited", retryAfterSeconds: 9 });
    expect(profileSaveErrorOf(new UserApiError("validation"))).toMatchObject({ kind: "failed" });
    for (const kind of ["network", "server", "unavailable", "malformed", "unknown"] as const) {
      expect(profileSaveErrorOf(new UserApiError(kind))).toMatchObject({ kind: "unconfirmed" });
    }
    expect(profileSaveErrorOf(new Error("boom"))).toMatchObject({ kind: "unconfirmed" });
  });

  it("只核对本次主动提交的字段：未提交的其他字段变化不算不匹配", () => {
    const profile = profileOf({ displayName: "Alice" });
    expect(profileMatchesUpdate({ displayName: "Alice" }, profile)).toBe(true);
    expect(profileMatchesUpdate({ displayName: "Bob" }, profile)).toBe(false);
    expect(profileMatchesUpdate({}, profile)).toBe(true);
  });
});

describe("真实 adapter + query：昵称 / 头像保存", () => {
  it("PATCH 响应未知 + 回读旧值 ⇒ unconfirmed，不伪称失败或成功", async () => {
    const api = apiOf();
    api.updateOwnProfile = vi.fn(async () => {
      throw new UserApiError("network");
    });
    api.getOwnProfile = vi.fn(async () => profileOf({ displayName: "Alice" }));
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountSave(client, controller);

    const error = await rejectionOf(saveRef.current?.({ displayName: "Bob" }));
    expect(isProfileSaveError(error)).toBe(true);
    expect(error).toMatchObject({ kind: "unconfirmed" });
  });

  it("PATCH 响应未知 + 回读目标字段一致 ⇒ resolve 已保存（只核对提交字段）", async () => {
    const api = apiOf();
    api.updateOwnProfile = vi.fn(async () => {
      throw new UserApiError("server", { status: 502 });
    });
    // 回读：提交了 displayName，已是目标值。
    api.getOwnProfile = vi.fn(async () => profileOf({ displayName: "Bob" }));
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountSave(client, controller);

    await expect(saveRef.current?.({ displayName: "Bob" })).resolves.toEqual({
      displayName: "Bob",
      bio: null,
      showTradingStats: true,
      discoverable: true,
    });
  });

  it("PATCH 响应未知 + 回读失败 ⇒ unconfirmed", async () => {
    const api = apiOf();
    api.updateOwnProfile = vi.fn(async () => {
      throw new UserApiError("network");
    });
    api.getOwnProfile = vi.fn(async () => {
      throw new UserApiError("network");
    });
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountSave(client, controller);

    const error = await rejectionOf(saveRef.current?.({ displayName: "Bob" }));
    expect(error).toMatchObject({ kind: "unconfirmed" });
  });

  it("PATCH 200 ⇒ resolve 服务端返回值；PATCH 401 ⇒ sessionExpired 且清会话", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountSave(client, controller);

    await expect(saveRef.current?.({ displayName: "Bob" })).resolves.toEqual({
      displayName: "Bob",
      bio: null,
      showTradingStats: true,
      discoverable: true,
    });

    api.updateOwnProfile = vi.fn(async () => {
      throw new UserApiError("unauthorized");
    });
    const error = await rejectionOf(saveRef.current?.({ displayName: "Carol" }));
    expect(error).toMatchObject({ kind: "sessionExpired" });
    expect(controller.snapshot()).toMatchObject({
      status: "signed-out",
      sessionPresent: false,
      signedOutReason: "invalid",
    });
  });

  it("旧 A save 在 controller 已 bind B、React 未重渲染时拒绝，不发 PATCH", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountSave(client, controller);
    const oldSave = saveRef.current;

    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS_B));
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const error = await rejectionOf(oldSave?.({ displayName: "Bob" }));
    expect(error).toMatchObject({ kind: "unconfirmed" });
    expect(api.updateOwnProfile).not.toHaveBeenCalled();
    expect(api.getOwnProfile).not.toHaveBeenCalled();
  });

  it("旧 A save 在 A→B→A（同 wallet/user、新 revision）后拒绝，不发 PATCH", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    const oldRevision = controller.snapshot().revision;

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountSave(client, controller);
    const oldSave = saveRef.current;

    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS_B));
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS));
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    expect(controller.snapshot().revision).not.toBe(oldRevision);

    const error = await rejectionOf(oldSave?.({ displayName: "Bob" }));
    expect(error).toMatchObject({ kind: "unconfirmed" });
    expect(api.updateOwnProfile).not.toHaveBeenCalled();
    expect(api.getOwnProfile).not.toHaveBeenCalled();
  });

  it("PATCH 429 ⇒ rateLimited + Retry-After 秒数", async () => {
    const api = apiOf();
    api.updateOwnProfile = vi.fn(async () => {
      throw new UserApiError("rate-limited", { retryAfterSeconds: 15 });
    });
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await mountSave(client, controller);

    const error = await rejectionOf(saveRef.current?.({ displayName: "Bob" }));
    expect(error).toMatchObject({ kind: "rateLimited", retryAfterSeconds: 15 });
  });
});
