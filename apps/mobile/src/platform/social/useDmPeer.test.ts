// 接线测试：useDmPeer 把本壳的公开资料读源交给 `@sigla/social` 的 useDmPeerProfile。
// 名字兜底 / 注销判定的行为测试在 contexts/social `useDmPeerProfile.test.tsx`。
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { PublicUserProfile, PublicUserSource } from "@sigla/users";
import { createTestPublicUserSource } from "@sigla/users/testing";

import { useDmPeer } from "./useDmPeer";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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

function Probe() {
  const peer = useDmPeer("u1");
  return createElement("Text", null, peer.name);
}

/** 渲染并等公开资料读结算后取名字。 */
async function nameOf(value: PublicUserProfile): Promise<string> {
  mocks.source = createTestPublicUserSource({ profiles: { u1: value } });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(createElement(QueryClientProvider, { client }, createElement(Probe))),
  );
  // 替身 source 同步结算：让出一轮宏任务即可落地 query 结果。
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  return renderer.container.queryAll((node) => node.type === "Text")[0]?.props[
    "children"
  ] as string;
}

describe("useDmPeer", () => {
  it("经本壳 publicUserSource 读到对方资料", async () => {
    expect(await nameOf(profile({ displayName: "Leen" }))).toBe("Leen");
  });
});
