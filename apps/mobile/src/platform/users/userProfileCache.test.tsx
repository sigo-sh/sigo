// SIGLA-1631 / Q15：本人资料的内存缓存生命周期。
//
// 三条边界：
// 1. 同一次 App、同身份资料不能被壳默认 5 分钟 gcTime 回收（A→B→A 还要只读展示）；
// 2. 没有资料页挂载时，显式退出 / 401 / 移除也要清**该身份**资料，不碰其他钱包；
// 3. 旧会话的晚成功 / 晚 401 不能重建被清掉的资料，也不能污染 A→B→A 后的新会话。
import { act, createElement, useEffect } from "react";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  UserRuntimeProvider,
  useUpdateUserProfileMutation,
  useUserProfile,
  type ProfileUpdate,
  type UserProfile,
} from "@sigla/users";
import { createUserSessionController, UserApiError, userProfileQueryKey } from "@sigla/users/shell";

import {
  ADDRESS_A,
  ADDRESS_B,
  apiOf,
  cacheClearingController,
  controllerOf,
  KEY_A,
  KEY_B,
  mount,
  NOW,
  ORIGIN,
  profileOf,
  sessionOf,
  storeOf,
  textOf,
  TOKEN,
} from "./testing/userProfileCacheTestUtils";
import { UserProfileCacheSync } from "./UserProfileCacheSync";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** 只读投影 `<用户名>|<stale>|<error>|<loading>`。 */
function ProfileProbe() {
  const read = useUserProfile();
  return createElement(
    "Text",
    null,
    `${read.profile?.username ?? "-"}|${read.stale}|${read.error ?? "-"}|${read.loading}`,
  );
}

const mutationRef: { current: ((update: ProfileUpdate) => Promise<UserProfile>) | null } = {
  current: null,
};

function MutationProbe() {
  const mutation = useUpdateUserProfileMutation();
  useEffect(() => {
    mutationRef.current = (update) => mutation.mutateAsync(update);
  });
  return createElement("Text", null, mutation.status);
}

function Harness({ showProfile }: { readonly showProfile: boolean }) {
  return createElement(
    "View",
    null,
    showProfile ? createElement(ProfileProbe) : null,
    createElement(UserProfileCacheSync),
  );
}

afterEach(() => {
  vi.useRealTimers();
  onlineManager.setOnline(true);
});

describe("本人资料缓存生命周期（SIGLA-1631 / Q15）", () => {
  it("超过壳默认 5 分钟仍保留同身份资料；退出后无资料页挂载也清该身份，其他钱包不受影响", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 5 * 60_000 } },
    });
    client.setQueryData(
      KEY_B,
      profileOf({ userId: "user-b", username: "bob", walletAddress: ADDRESS_B }),
    );

    const renderer = mount(client, controller, createElement(Harness, { showProfile: true }));
    await vi.waitFor(async () => expect(textOf(renderer.container)).toBe("alice|false|-|false"));

    // 资料页卸载，只剩常驻的缓存生命周期桥。
    await act(async () =>
      renderer.render(
        createElement(
          QueryClientProvider,
          { client },
          createElement(
            UserRuntimeProvider,
            { deps: { session: controller } },
            createElement(Harness, { showProfile: false }),
          ),
        ),
      ),
    );

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await act(async () => {
      vi.advanceTimersByTime(6 * 60_000);
    });
    expect(client.getQueryData(KEY_A)).toBeDefined();
    vi.useRealTimers();

    await act(async () => {
      await controller.signOut();
    });
    await vi.waitFor(() => expect(client.getQueryData(KEY_A)).toBeUndefined());
    // 别的钱包的资料不能被顺手清掉。
    expect(client.getQueryData(KEY_B)).toBeDefined();
  });

  it("退出后旧 PATCH 成功不重建被清掉的资料", async () => {
    let resolveUpdate: (profile: UserProfile) => void = () => undefined;
    const api = apiOf();
    api.updateOwnProfile = vi.fn(
      () =>
        new Promise<UserProfile>((resolve) => {
          resolveUpdate = resolve;
        }),
    );
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(KEY_A, profileOf());
    const renderer = mount(
      client,
      controller,
      createElement(
        "View",
        null,
        createElement(MutationProbe),
        createElement(UserProfileCacheSync),
      ),
    );
    await vi.waitFor(() => expect(textOf(renderer.container)).toBe("idle"));

    let pending: Promise<UserProfile> | undefined;
    await act(async () => {
      pending = mutationRef.current?.({ displayName: "Alice" });
    });
    await vi.waitFor(() => expect(api.updateOwnProfile).toHaveBeenCalledOnce());

    await act(async () => {
      await controller.signOut();
    });
    await vi.waitFor(() => expect(client.getQueryData(KEY_A)).toBeUndefined());

    await act(async () => {
      resolveUpdate(profileOf({ displayName: "Alice" }));
      await expect(pending).rejects.toMatchObject({ code: "superseded" });
    });
    expect(client.getQueryData(KEY_A)).toBeUndefined();
  });

  it("A 退出等待本机存储期间切到 B：仍清 A 的资料，不清 B；B 会话保持 ready", async () => {
    let resolveRemove: (removed: boolean) => void = () => undefined;
    const api = apiOf();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const controller = createUserSessionController({
      apiForOrigin: () => api,
      store: {
        ...storeOf(),
        removeIfTokenMatches: () =>
          new Promise<boolean>((resolve) => {
            resolveRemove = resolve;
          }),
      },
      signer: null,
      resolveApiOrigin: () => ORIGIN,
      now: () => NOW,
      onSessionCleared: (identity) => {
        client.removeQueries({ queryKey: userProfileQueryKey(identity), exact: true });
      },
    });
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    client.setQueryData(KEY_A, profileOf());
    client.setQueryData(
      KEY_B,
      profileOf({ userId: "user-b", username: "bob", walletAddress: ADDRESS_B }),
    );

    const pendingSignOut = controller.signOut();
    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS_B));
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    await act(async () => {
      resolveRemove(true);
      await pendingSignOut;
    });
    await vi.waitFor(() => expect(client.getQueryData(KEY_A)).toBeUndefined());
    expect(client.getQueryData(KEY_B)).toBeDefined();
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      walletAddress: ADDRESS_B,
      userId: "user-b",
    });
  });

  it("A 退出 pending → B → A：旧 A 缓存仍按明确退出清掉，B 不受影响", async () => {
    let resolveRemove: (removed: boolean) => void = () => undefined;
    const api = apiOf();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const controller = createUserSessionController({
      apiForOrigin: () => api,
      store: {
        ...storeOf(),
        removeIfTokenMatches: () =>
          new Promise<boolean>((resolve) => {
            resolveRemove = resolve;
          }),
      },
      signer: null,
      resolveApiOrigin: () => ORIGIN,
      now: () => NOW,
      onSessionCleared: (identity) => {
        client.removeQueries({ queryKey: userProfileQueryKey(identity), exact: true });
      },
    });
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    client.setQueryData(KEY_A, profileOf());
    client.setQueryData(
      KEY_B,
      profileOf({ userId: "user-b", username: "bob", walletAddress: ADDRESS_B }),
    );

    const pendingSignOut = controller.signOut();
    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS_B));
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS_A));

    await act(async () => {
      resolveRemove(true);
      await pendingSignOut;
    });
    await vi.waitFor(() => expect(client.getQueryData(KEY_A)).toBeUndefined());
    expect(client.getQueryData(KEY_B)).toBeDefined();
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      walletAddress: ADDRESS_A,
      userId: "user-a",
    });
  });

  it("移除非活跃 A：按记录清 A 资料，当前 B 的资料与会话不受影响", async () => {
    const api = apiOf();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const controller = createUserSessionController({
      apiForOrigin: () => api,
      store: { ...storeOf(), removeAllForWallet: async () => [sessionOf(ADDRESS_A, "user-a")] },
      signer: null,
      resolveApiOrigin: () => ORIGIN,
      now: () => NOW,
      onSessionCleared: (identity) => {
        client.removeQueries({ queryKey: userProfileQueryKey(identity), exact: true });
      },
    });
    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    client.setQueryData(KEY_A, profileOf());
    client.setQueryData(
      KEY_B,
      profileOf({ userId: "user-b", username: "bob", walletAddress: ADDRESS_B }),
    );

    await act(async () => {
      await controller.forgetWallet(ADDRESS_A);
    });
    await vi.waitFor(() => expect(client.getQueryData(KEY_A)).toBeUndefined());
    expect(client.getQueryData(KEY_B)).toBeDefined();
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      walletAddress: ADDRESS_B,
    });
  });

  it("A 的晚 401 在 A→B 后不能清新会话 / 新身份缓存", async () => {
    let rejectRead: (error: unknown) => void = () => undefined;
    const api = apiOf();
    api.getOwnProfile = vi.fn(
      () =>
        new Promise<UserProfile>((_resolve, reject) => {
          rejectRead = reject;
        }),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const controller = cacheClearingController(api, client);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    client.setQueryData(KEY_A, profileOf());
    client.setQueryData(
      KEY_B,
      profileOf({ userId: "user-b", username: "bob", walletAddress: ADDRESS_B }),
    );

    const late401 = controller.readProfile();
    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    await act(async () => {
      rejectRead(new UserApiError("unauthorized"));
      await expect(late401).rejects.toBeInstanceOf(UserApiError);
    });
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      walletAddress: ADDRESS_B,
      userId: "user-b",
      signedOutReason: null,
    });
    expect(client.getQueryData(KEY_B)).toBeDefined();
    expect(client.getQueryData(KEY_A)).toBeDefined();
  });

  it("A→B→A：旧会话的晚成功 / 晚 401 都不影响新会话", async () => {
    let resolveRead: (profile: UserProfile) => void = () => undefined;
    let rejectRead: (error: unknown) => void = () => undefined;
    const api = apiOf();
    api.getOwnProfile = vi.fn(
      () =>
        new Promise<UserProfile>((resolve, reject) => {
          resolveRead = resolve;
          rejectRead = reject;
        }),
    );
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const lateSuccess = controller.readProfile();
    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().walletAddress).toBe(ADDRESS_B));
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    await act(async () => {
      resolveRead(profileOf());
      await expect(lateSuccess).rejects.toMatchObject({ code: "superseded" });
    });
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      walletAddress: ADDRESS_A,
      userId: "user-a",
    });

    const late401 = controller.readProfile();
    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    await act(async () => {
      rejectRead(new UserApiError("unauthorized"));
      await expect(late401).rejects.toBeInstanceOf(UserApiError);
    });
    expect(controller.snapshot()).toMatchObject({
      status: "ready",
      sessionPresent: true,
      walletAddress: ADDRESS_A,
      signedOutReason: null,
    });
  });

  it("离线：有缓存只读 stale，无缓存显示 network 重试；联网后可重新取到", async () => {
    const api = apiOf();
    const controller = controllerOf(api);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    onlineManager.setOnline(false);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, networkMode: "online" } },
    });
    const renderer = mount(client, controller, createElement(ProfileProbe));
    await vi.waitFor(() => expect(textOf(renderer.container)).toBe("-|false|network|false"));
    expect(api.getOwnProfile).not.toHaveBeenCalled();

    await act(async () => {
      onlineManager.setOnline(true);
      await client.refetchQueries({ queryKey: KEY_A });
    });
    await vi.waitFor(() => expect(textOf(renderer.container)).toBe("alice|false|-|false"));

    // 有缓存时断网：保留只读资料并标记未刷新，不当作未登录 / 未注册。
    onlineManager.setOnline(false);
    await act(async () => {
      await client.refetchQueries({ queryKey: KEY_A });
    });
    await vi.waitFor(() => expect(textOf(renderer.container)).toBe("alice|true|network|false"));
  });

  it("活跃资料 observer 在场时退出：先提交 signed-out 再清缓存，不拿旧 token 重取", async () => {
    const api = apiOf();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const controller = cacheClearingController(api, client);
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    const renderer = mount(client, controller, createElement(ProfileProbe));
    await vi.waitFor(async () => expect(textOf(renderer.container)).toBe("alice|false|-|false"));
    expect(api.getOwnProfile).toHaveBeenCalledOnce();

    await act(async () => {
      await controller.signOut();
    });
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("signed-out"));
    await vi.waitFor(() => expect(client.getQueryData(KEY_A)).toBeUndefined());
    expect(api.getOwnProfile).toHaveBeenCalledOnce();
  });

  it("queryKey 只含已验证身份的原语，不含 token / revision", () => {
    expect(JSON.stringify(KEY_A)).not.toContain(TOKEN);
    expect(JSON.stringify(KEY_A)).not.toContain("revision");
    expect(KEY_A.every((part) => typeof part === "string")).toBe(true);
  });
});
