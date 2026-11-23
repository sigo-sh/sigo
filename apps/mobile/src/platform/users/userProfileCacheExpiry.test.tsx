// SIGLA-1631 / Q15：本地过期按**被条件删除的那条记录**清资料缓存。
//
// 从 `userProfileCache.test.tsx` 拆出（`max-lines` 硬上限）：断言原样保留，只挪位置；
// 共用夹具见 `./testing/userProfileCacheTestUtils`。
import { act, createElement } from "react";
import { onlineManager, QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useUserProfile, type UserSessionStore } from "@sigla/users";
import { userProfileQueryKey } from "@sigla/users/shell";

import {
  ADDRESS_A,
  ADDRESS_B,
  apiOf,
  controllerOf,
  KEY_A,
  KEY_B,
  mount,
  NOW,
  profileOf,
  sessionOf,
  storeOf,
  textOf,
} from "./testing/userProfileCacheTestUtils";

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

afterEach(() => {
  vi.useRealTimers();
  onlineManager.setOnline(true);
});

describe("本地过期只清被删记录的身份（SIGLA-1631 / Q15）", () => {
  it("A ready → B ready → 绑回 A 已过期：只清 A，B 的资料与离线只读仍在", async () => {
    const api = apiOf();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, networkMode: "online" } },
    });
    const base = storeOf();
    let aExpired = false;
    const store: UserSessionStore = {
      ...base,
      read: async (target) =>
        aExpired && target.walletAddress === ADDRESS_A
          ? { ...sessionOf(ADDRESS_A, "user-a"), sessionExpiresAt: new Date(NOW - 1).toISOString() }
          : base.read(target),
    };
    const controller = controllerOf(
      api,
      (identity) => client.removeQueries({ queryKey: userProfileQueryKey(identity), exact: true }),
      store,
    );
    controller.bindWallet(ADDRESS_A);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));

    client.setQueryData(KEY_A, profileOf());
    client.setQueryData(
      KEY_B,
      profileOf({ userId: "user-b", username: "bob", walletAddress: ADDRESS_B }),
    );

    aExpired = true;
    await act(async () => {
      controller.bindWallet(ADDRESS_A);
    });
    await vi.waitFor(() =>
      expect(controller.snapshot()).toMatchObject({
        status: "signed-out",
        signedOutReason: "expired",
        sessionPresent: false,
      }),
    );
    // 无 observer 也清 A；B 不受「上一份身份」兜底影响。
    await vi.waitFor(() => expect(client.getQueryData(KEY_A)).toBeUndefined());
    expect(client.getQueryData(KEY_B)).toBeDefined();
    // 过期是绑定时发现的：没有拿 A 的身份去读 /me。
    expect(api.getOwnProfile).not.toHaveBeenCalled();

    // B 回绑后离线仍只读展示 B 的资料（证明 B 缓存没被顺手删掉）。
    controller.bindWallet(ADDRESS_B);
    await vi.waitFor(() => expect(controller.snapshot().status).toBe("ready"));
    onlineManager.setOnline(false);
    const renderer = mount(client, controller, createElement(ProfileProbe));
    await vi.waitFor(() => expect(textOf(renderer.container)).toBe("bob|true|network|false"));
  });
});
