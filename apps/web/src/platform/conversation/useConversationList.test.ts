// @vitest-environment jsdom
// 壳的装配：两条摘要流经包的 `mergeConversationSources` 合一。真 hook 跑在假 apps/bot（路由表）+ 假私信（内存 DO）上（ADR-0323 §5）。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { botRuntimeSlot, type BotOwnerSession } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { socialRuntimeSlot } from "@sigla/social";
import { createFakeDirectConversation, createTestSocialRuntime } from "@sigla/social/testing";

import { useConversationList } from "./useConversationList";

const SESSION: BotOwnerSession = createTestBotOwnerSession({ userId: "b" });

/** 线上形状的 bot（时间戳是 ISO 串）。 */
const wireBot = {
  botId: "b",
  name: "b",
  instructions: "",
  templateKey: null,
  avatar: { shape: "bell", color: "amber" },
  notificationsMuted: false,
  lastMessageAt: "2026-11-03T08:00:00.000Z",
  lastMessagePreview: "gm",
  unread: false,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-03T08:00:00.000Z",
};

let restoreFetch: () => void = () => undefined;

async function setup(options: { readonly botRoutes?: boolean; readonly dm?: boolean } = {}) {
  const bot = createTestBotRuntime({
    routes: options.botRoutes === false ? {} : { "GET /bots": { bots: [wireBot] } },
  });
  restoreFetch = bot.installFetch();
  const fake = createFakeDirectConversation({ a: "a", b: "b" });
  if (options.dm === true) {
    await fake.clientFor("a").conversations.send(fake.conversationId, {
      messageId: "01KS1G1A213400000000000001",
      body: "hi",
    });
    fake.deliver();
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client },
      createElement(
        RuntimeRegistryProvider,
        {
          create: () => [
            bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
            bindRuntime(botRuntimeSlot, bot.runtime),
            bindRuntime(socialRuntimeSlot, createTestSocialRuntime({ dm: fake.clientFor("b") })),
          ],
        },
        children,
      ),
    );
  };
}

afterEach(() => restoreFetch());

describe("useConversationList", () => {
  it("两条流合一：私信与 bot 按 activityAt 倒序；两条流都落定才不在加载", async () => {
    const wrapper = await setup({ dm: true });
    const { result } = renderHook(() => useConversationList(SESSION, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });
    await waitFor(() =>
      expect(result.current.conversations.map((c) => `${c.source}:${c.id}`)).toEqual([
        "dm:dm_fake",
        "bot:b",
      ]),
    );
    expect(result.current.isLoading).toBe(false);
  });

  it("任一来源加载中即加载中（bot 列表没回）", async () => {
    const wrapper = await setup({ botRoutes: false, dm: true });
    const { result } = renderHook(() => useConversationList(SESSION, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });
    await waitFor(() => expect(result.current.conversations.map((c) => c.source)).toEqual(["dm"]));
    await waitFor(() => expect(result.current.isLoading).toBe(true));
  });

  it("未登录：空列表、不在加载", async () => {
    const wrapper = await setup();
    const { result } = renderHook(() => useConversationList(null, ACTIVE_MARKET_DATA_DEMAND), {
      wrapper,
    });
    expect(result.current).toEqual({ conversations: [], isLoading: false });
  });
});
