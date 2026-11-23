// @vitest-environment jsdom
// 接线测试：useDmPeer 把本壳的公开资料读源交给 `@sigla/social` 的 useDmPeerProfile。
// 名字兜底 / 注销判定的行为测试在 contexts/social `useDmPeerProfile.test.tsx`。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PublicUserProfile, PublicUserSource } from "@sigla/users";
import { createTestPublicUserSource } from "@sigla/users/testing";

import { useDmPeer } from "./useDmPeer";

const mocks = vi.hoisted(() => ({ source: null as PublicUserSource | null }));

// 真 `usePublicUserProfile` 读壳给的公开 source：替身 source 按 userId 回资料或抛错。
vi.mock("../users/publicUserSource", () => ({ publicUserSource: () => mocks.source }));
vi.mock("@lingui/react", () => {
  const translate = (descriptor: string | { id: string; message?: string }) =>
    typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id);
  return { useLingui: () => ({ _: translate, i18n: { _: translate, locale: "en-US" } }) };
});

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

/** 等公开资料读结算后取 hook 结果。 */
async function peer(value: PublicUserProfile) {
  mocks.source = createTestPublicUserSource({ profiles: { u1: value } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
  const { result } = renderHook(() => useDmPeer("u1"), { wrapper });
  await waitFor(() => expect(client.getQueryCache().getAll()[0]?.state.status).not.toBe("pending"));
  return result.current;
}

describe("useDmPeer", () => {
  it("经本壳 publicUserSource 读到对方资料", async () => {
    expect((await peer(profile({ displayName: "Leen" }))).name).toBe("Leen");
  });
});
