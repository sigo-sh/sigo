// 壳的装配：两条摘要流经包的 `mergeConversationSources` 合一。真 hook 跑在假 apps/bot（路由表）+ 假私信（内存 DO）上（ADR-0323 §5）。
// hook 经 React Compiler 编译，必须在组件里跑：用仓内 `test-renderer` 挂一个探针组件读返回值。
import { act, createElement, useLayoutEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { botRuntimeSlot, type BotOwnerSession } from "@sigla/bot";
import { createTestBotOwnerSession, createTestBotRuntime } from "@sigla/bot/testing";
import type { ConversationList } from "@sigla/conversation-store";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { socialRuntimeSlot } from "@sigla/social";
import { createFakeDirectConversation, createTestSocialRuntime } from "@sigla/social/testing";

import { useConversationList } from "./useConversationList";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const SESSION: BotOwnerSession = createTestBotOwnerSession({ userId: "b" });
const probe: { current: ConversationList | null } = { current: null };
const roots: ReturnType<typeof createRoot>[] = [];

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

function Probe({ session }: { readonly session: BotOwnerSession | null }) {
  const list = useConversationList(session, ACTIVE_MARKET_DATA_DEMAND);
  useLayoutEffect(() => {
    probe.current = list;
  });
  return null;
}

async function mount(
  session: BotOwnerSession | null,
  options: { readonly botRoutes?: boolean; readonly dm?: boolean } = {},
): Promise<void> {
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
  const root = createRoot();
  roots.push(root);
  await act(async () =>
    root.render(
      createElement(
        QueryClientProvider,
        { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }) },
        createElement(
          RuntimeRegistryProvider,
          {
            create: () => [
              bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
              bindRuntime(botRuntimeSlot, bot.runtime),
              bindRuntime(socialRuntimeSlot, createTestSocialRuntime({ dm: fake.clientFor("b") })),
            ],
          },
          createElement(Probe, { session }),
        ),
      ),
    ),
  );
}

beforeEach(() => {
  probe.current = null;
});

afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => root.unmount());
  restoreFetch();
  probe.current = null;
});

describe("useConversationList", () => {
  it("两条流合一：私信与 bot 按 activityAt 倒序；两条流都落定才不在加载", async () => {
    await mount(SESSION, { dm: true });
    await vi.waitFor(() =>
      expect(probe.current?.conversations.map((c) => `${c.source}:${c.id}`)).toEqual([
        "dm:dm_fake",
        "bot:b",
      ]),
    );
    expect(probe.current?.isLoading).toBe(false);
  });

  it("任一来源加载中即加载中（bot 列表没回）", async () => {
    await mount(SESSION, { botRoutes: false, dm: true });
    await vi.waitFor(() =>
      expect(probe.current?.conversations.map((c) => c.source)).toEqual(["dm"]),
    );
    await vi.waitFor(() => expect(probe.current?.isLoading).toBe(true));
  });

  it("未登录：空列表、不在加载", async () => {
    await mount(null);
    expect(probe.current).toEqual({ conversations: [], isLoading: false });
  });
});
