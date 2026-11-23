// @vitest-environment jsdom
// [[首页快照]]（ADR-0240）：回灌先于网络、网络结果写回、只作展示的几条边界。
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { randomBotAvatar } from "../../domain/value-objects/botAvatar";
import type { BotView } from "../../domain/value-objects/chatProtocol";
import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { useBotRuntime } from "../providers/botRuntimeSlot";
import { useBotAccessResult } from "./useBotAccess";
import { useBots } from "./useBots";

vi.mock("../providers/botRuntimeSlot", () => ({ useBotRuntime: vi.fn() }));

const fetched = vi.hoisted(() => ({
  me: vi.fn<() => Promise<unknown>>(),
  bots: vi.fn<() => Promise<readonly BotView[]>>(),
}));
vi.mock("../../infrastructure/client/botAccessApi", async (original) => ({
  ...(await original<typeof import("../../infrastructure/client/botAccessApi")>()),
  fetchBotAccess: fetched.me,
}));
vi.mock("../../infrastructure/client/botApi", async (original) => ({
  ...(await original<typeof import("../../infrastructure/client/botApi")>()),
  createBotApi: () => ({ list: fetched.bots }),
}));

const DEMAND = { display: true, data: true };
const SESSION = {
  status: "ready",
  walletEpoch: 1,
  revision: 1,
  apiOrigin: "https://api.test",
  walletAddress: "0xabc",
  userId: "u1",
  sessionPresent: true,
} as unknown as BotOwnerSession;
const OWNER = "u1@https://bot.test";

const AVATAR = randomBotAvatar(() => 0);

function botView(botId: string): BotView {
  return {
    botId,
    name: botId,
    instructions: "",
    avatar: AVATAR,
    templateKey: null,
    notificationsMuted: false,
    lastMessageAt: null,
    lastMessagePreview: null,
    unread: false,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}

const PLATFORM = createTestPlatformRuntime();

function setup(records: Record<string, unknown> = {}, credential = "ok") {
  const store = new Map(Object.entries(records));
  const homeSnapshot = {
    read: vi.fn(async (_owner: string, record: string) => store.get(record) ?? null),
    write: vi.fn(async (_owner: string, record: string, value: unknown) => {
      store.set(record, value);
    }),
    remove: vi.fn(async (_owner: string, record: string) => {
      store.delete(record);
    }),
  };
  const runtime = {
    botOrigin: () => "https://bot.test",
    readOwnerCredential: async () =>
      credential === "ok" ? { kind: "ok", accessToken: "t" } : { kind: credential },
    settleRejectedSession: async () => "cleared",
    threadReplica: null,
    homeSnapshot,
  } as unknown as BotRuntime;
  vi.mocked(useBotRuntime).mockReturnValue(runtime);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, PLATFORM)]}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </RuntimeRegistryProvider>
  );
  return { homeSnapshot, store, wrapper };
}

const never = () => new Promise<never>(() => undefined);

const KEY_FAILURE = {
  credentialId: "c1",
  provider: "deepseek",
  endpointName: null,
  region: null,
  reason: "invalid_key",
  since: "2026-11-06T10:42:00.000Z",
  chat: true,
  check: false,
  pausedRoutines: 1,
  pausedBotIds: ["b1"],
};

describe("首页快照", () => {
  beforeEach(() => {
    fetched.me.mockReset();
    fetched.bots.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  it("有快照 ⇒ 网络没回也拿得到列表与 /me；网络结果到了覆盖并写回", async () => {
    const { homeSnapshot, wrapper } = setup({
      "home:access": {
        status: "ok",
        owner: {
          status: "active",
          purgeAt: null,
          keyFailures: [KEY_FAILURE],
          modelAccess: "byok",
        },
      },
      "home:bots": { bots: [botView("old")] },
    });
    let release: (bots: readonly BotView[]) => void = () => undefined;
    fetched.bots.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    fetched.me.mockImplementation(never);
    const { result } = renderHook(
      () => ({
        bots: useBots(SESSION, DEMAND),
        access: useBotAccessResult(SESSION, DEMAND),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.bots.data?.[0]?.botId).toBe("old"));
    expect(result.current.access.access).toMatchObject({
      status: "ok",
      keyFailures: [KEY_FAILURE],
    });
    await waitFor(() => expect(fetched.bots).toHaveBeenCalled());
    release([botView("new")]);
    await waitFor(() => expect(result.current.bots.data?.[0]?.botId).toBe("new"));
    await waitFor(() =>
      expect(homeSnapshot.write).toHaveBeenCalledWith(OWNER, "home:bots", {
        bots: [botView("new")],
      }),
    );
  });

  it("服务端说没有 bot ⇒ 删快照，不记空列表", async () => {
    const { homeSnapshot, wrapper } = setup({ "home:bots": { bots: [botView("old")] } });
    fetched.bots.mockResolvedValue([]);
    const { result } = renderHook(() => useBots(SESSION, DEMAND), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual([]));
    await waitFor(() => expect(homeSnapshot.remove).toHaveBeenCalledWith(OWNER, "home:bots"));
    expect(homeSnapshot.write).not.toHaveBeenCalled();
  });

  it("响应回来时会话已结束 ⇒ 不写回（清完不能被回填）", async () => {
    const { homeSnapshot, wrapper } = setup({}, "stale");
    fetched.me.mockResolvedValue({ status: "session_invalid" });
    const { result } = renderHook(() => useBotAccessResult(SESSION, DEMAND), { wrapper });
    await waitFor(() => expect(result.current.localReady).toBe(true));
    await waitFor(() => expect(result.current.access).toEqual({ status: "session_invalid" }));
    expect(homeSnapshot.write).not.toHaveBeenCalled();
  });

  it("/me 只记 ok：维护中不在下次冷启动重放", async () => {
    const { homeSnapshot, wrapper } = setup();
    fetched.me.mockResolvedValue({ status: "paused" });
    const { result } = renderHook(() => useBotAccessResult(SESSION, DEMAND), { wrapper });
    await waitFor(() => expect(result.current.access).toEqual({ status: "paused" }));
    expect(homeSnapshot.write).not.toHaveBeenCalled();
  });

  it("回灌结束前不发网络；没有快照 ⇒ localReady 且 access 仍 undefined（进对话态出骨架）", async () => {
    const { wrapper } = setup();
    fetched.me.mockImplementation(never);
    const { result } = renderHook(() => useBotAccessResult(SESSION, DEMAND), { wrapper });
    expect(result.current.localReady).toBe(false);
    expect(fetched.me).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.localReady).toBe(true));
    expect(result.current.access).toBeUndefined();
  });

  it("坏快照 ⇒ 当作没有，不把它交给 UI", async () => {
    const { wrapper } = setup({ "home:bots": { bots: [{ botId: 1 }] } });
    fetched.bots.mockImplementation(never);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { result } = renderHook(() => useBots(SESSION, DEMAND), { wrapper });
    await waitFor(() => expect(fetched.bots).toHaveBeenCalled());
    expect(result.current.data).toBeUndefined();
  });
});
