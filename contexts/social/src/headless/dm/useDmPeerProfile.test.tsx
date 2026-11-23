// @vitest-environment jsdom
// 私信对方展示资料（SIGLA-2141）：注销用户的公开资料 404，列表行与可访问标签兜底同一句「Deactivated user」；
// 临时错误不冒充已注销。规则归本 hook，两壳只测读源接线。
import type { ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { PublicUserProfile } from "@sigla/users";
import { UserApiError } from "@sigla/users/shell";
import { createTestPublicUserSource } from "@sigla/users/testing";

import { useDmPeerProfile } from "./useDmPeerProfile";

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

function profile(over: Partial<PublicUserProfile>): PublicUserProfile {
  return {
    userId: "u1",
    username: "for",
    displayName: null,
    avatar: { kind: "preset", id: "default" },
    followerCount: 0,
    followingCount: 0,
    bio: null,
    joinedAt: "2026-10-01T00:00:00.000Z",
    ...over,
  };
}

/** 等公开资料读结算（成功或失败）后取 hook 结果。 */
async function peer(value: PublicUserProfile | Error) {
  const source = createTestPublicUserSource({ profiles: { u1: value } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </I18nProvider>
  );
  const { result } = renderHook(() => useDmPeerProfile(source, "u1"), { wrapper });
  await waitFor(() => expect(client.getQueryCache().getAll()[0]?.state.status).not.toBe("pending"));
  return result.current;
}

describe("useDmPeerProfile", () => {
  it("公开资料 404（已注销）→ 名字兜底「Deactivated user」，user 保持空让头像回落默认", async () => {
    const current = await peer(new UserApiError("not-found"));
    expect(current.name).toBe("Deactivated user");
    expect(current.user).toBeUndefined();
  });

  it("正常资料用展示名，缺展示名回落 @用户名", async () => {
    expect((await peer(profile({ displayName: "Leen" }))).name).toBe("Leen");
    expect((await peer(profile({ displayName: null }))).name).toBe("@for");
  });

  it("网络 / 服务端临时错误不冒充已注销", async () => {
    expect((await peer(new UserApiError("network"))).name).toBe("");
    expect((await peer(new UserApiError("server"))).name).toBe("");
  });
});
