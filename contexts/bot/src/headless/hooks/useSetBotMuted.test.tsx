// @vitest-environment jsdom
// 静音通知（SIGLA-1680）：PATCH notificationsMuted。列表缓存乐观改、即时反映，失败回滚。
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import type { BotView } from "../../domain/value-objects/chatProtocol";
import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { botRuntimeSlot } from "../providers/botRuntimeSlot";
import { botsKey, useSetBotMuted } from "./useBots";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const PLATFORM = createTestPlatformRuntime();
const SESSION = { userId: "u1", walletAddress: "0xabc" } as BotOwnerSession;

const mocks = vi.hoisted(() => ({ update: vi.fn() }));

vi.mock("../../infrastructure/client/botApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../infrastructure/client/botApi")>()),
  createBotApi: () => ({ update: mocks.update }),
}));

const RUNTIME: BotRuntime = {
  botOrigin: () => "https://bot.test",
  readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "token" }),
  settleRejectedSession: () => Promise.resolve("cleared"),
  visibility: { isVisible: () => true, subscribe: () => () => undefined },
  randomId: () => "id",
  threadReplica: null,
  replicaContentFilter: { strip: (message) => message, strippedVersion: -1 },
  homeSnapshot: null,
};

const BOT = {
  botId: "b1",
  name: "Alpha",
  notificationsMuted: false,
} as BotView;

function mount<T>(useHook: () => T) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: 0 } } });
  client.setQueryData(botsKey(RUNTIME, "testnet", SESSION), [BOT]);
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(
      RuntimeRegistryProvider,
      {
        create: () => [
          bindRuntime(botRuntimeSlot, RUNTIME),
          bindRuntime(platformRuntimeSlot, PLATFORM),
        ],
      },
      createElement(QueryClientProvider, { client }, children),
    );
  const hook = renderHook(useHook, { wrapper });
  return { client, hook };
}

const cached = (client: QueryClient) =>
  client.getQueryData<readonly BotView[]>(botsKey(RUNTIME, "testnet", SESSION))?.[0]
    ?.notificationsMuted;

beforeEach(() => {
  mocks.update.mockReset();
});

describe("useSetBotMuted", () => {
  it("PATCH 只带 notificationsMuted；回执前缓存已改", async () => {
    let resolve: (bot: BotView) => void = () => undefined;
    mocks.update.mockReturnValue(new Promise<BotView>((r) => (resolve = r)));
    const { client, hook } = mount(() => useSetBotMuted(SESSION));
    await act(async () => hook.result.current.mutate({ botId: "b1", muted: true }));
    expect(mocks.update).toHaveBeenCalledWith("b1", { notificationsMuted: true });
    expect(cached(client)).toBe(true);
    await act(async () => resolve({ ...BOT, notificationsMuted: true }));
  });

  it("服务端失败 ⇒ 回滚", async () => {
    mocks.update.mockRejectedValue(new Error("boom"));
    const { client, hook } = mount(() => useSetBotMuted(SESSION));
    await act(async () => hook.result.current.mutate({ botId: "b1", muted: true }));
    expect(cached(client)).toBe(false);
  });
});
