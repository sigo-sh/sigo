// Bot 线程在会话 store 之上的专属层（SIGLA-1897 → SIGLA-1929）：副本端口绑定、Bot 的清除入口、意图预取票、在途层与动作。
// 通用的副本读写 / 四种清除 / 分页在 `@sigla/conversation-store` 的测试里。
import type { UIMessage } from "ai";
import { afterEach, describe, expect, it, vi } from "vitest";

import { applyConversationFrame, type ConversationReplica } from "@sigla/conversation-store";

import type {
  BotOwnerSession,
  BotRuntime,
  ThreadReplicaPort,
} from "../../infrastructure/client/botRuntime";
import {
  attachThreadController,
  forgetBotThread,
  publishThreadLive,
  rememberPrefetchedTicket,
  resetThreadStoresForTest,
  takePrefetchedTicket,
  threadLiveStoreFor,
  threadOwnerOf,
  threadStoreFor,
  withThreadCleanup,
} from "./threadStore";

const msg = (id: string): UIMessage => ({ id, role: "assistant", parts: [] });

/** 内存版副本端口：记下每次调用。 */
function memoryPort(seed: Record<string, ConversationReplica<UIMessage>> = {}) {
  const data = new Map(Object.entries(seed));
  const port: ThreadReplicaPort = {
    read: vi.fn((owner: string, conversation: string) =>
      Promise.resolve(data.get(`${owner}/${conversation}`) ?? null),
    ),
    write: vi.fn((owner: string, conversation: string, replica: ConversationReplica<UIMessage>) => {
      data.set(`${owner}/${conversation}`, replica);
      return Promise.resolve();
    }),
    remove: vi.fn((owner: string, conversation: string) => {
      data.delete(`${owner}/${conversation}`);
      return Promise.resolve();
    }),
    clear: vi.fn(() => {
      data.clear();
      return Promise.resolve();
    }),
  };
  return { port, data };
}

function runtimeWith(
  port: ThreadReplicaPort | null,
  settle: BotRuntime["settleRejectedSession"] = () => Promise.resolve("cleared"),
): BotRuntime {
  return {
    botOrigin: () => "https://bot.test",
    readOwnerCredential: () => Promise.resolve({ kind: "ok", accessToken: "t" }),
    settleRejectedSession: settle,
    visibility: { isVisible: () => true, subscribe: () => () => undefined },
    randomId: () => "id",
    threadReplica: port,
    replicaContentFilter: { strip: (message) => message, strippedVersion: -1 },
    homeSnapshot: null,
  };
}

const SESSION = { userId: "u1" } as BotOwnerSession;
const OWNER = "u1@https://bot.test";
const REPLICA: ConversationReplica<UIMessage> = {
  version: 3,
  messages: [msg("a1")],
  hasOlder: false,
  readingAnchor: null,
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => resetThreadStoresForTest());

describe("线程 store × 本地副本（经 withThreadCleanup 绑定到 bot 来源）", () => {
  it("所有者键 = 用户 × bot origin", () => {
    expect(threadOwnerOf(runtimeWith(null), SESSION)).toBe(OWNER);
  });

  it("副本键 = bot:<botId>；读到副本后同步帧写回", async () => {
    const { port, data } = memoryPort({ [`${OWNER}/bot:b1`]: REPLICA });
    withThreadCleanup(runtimeWith(port));
    const store = threadStoreFor(OWNER, "b1");
    expect(threadStoreFor(OWNER, "b1")).toBe(store);
    expect(store.getState().conversation.syncState).toBe("hydrating");
    await flush();
    expect(store.getState().conversation).toMatchObject({ syncState: "syncing", version: 3 });
    applyConversationFrame(store, {
      kind: "sync",
      mode: "delta",
      messages: [msg("a2")],
      version: 5,
      readBoundary: null,
    });
    expect(data.get(`${OWNER}/bot:b1`)).toMatchObject({ version: 5 });
  });

  it("bot 被删：只清这个 bot 的副本、内存 store 与预取票", async () => {
    const { port, data } = memoryPort({
      [`${OWNER}/bot:b1`]: REPLICA,
      [`${OWNER}/bot:b2`]: REPLICA,
    });
    withThreadCleanup(runtimeWith(port));
    const store = threadStoreFor(OWNER, "b1");
    rememberPrefetchedTicket(OWNER, "b1", () => Promise.resolve("t-1"));
    await forgetBotThread(OWNER, "b1");
    expect(port.remove).toHaveBeenCalledWith(OWNER, "bot:b1");
    expect(data.has(`${OWNER}/bot:b2`)).toBe(true);
    expect(threadStoreFor(OWNER, "b1")).not.toBe(store);
    await expect(takePrefetchedTicket(OWNER, "b1")).resolves.toBeNull();
  });

  it("会话被拒（settleRejectedSession 经 runtime 包装）：全清；被拒的是旧会话（stale）不动", async () => {
    const { port, data } = memoryPort({ [`${OWNER}/bot:b1`]: REPLICA });
    const runtime = runtimeWith(port);
    const store = threadStoreFor(OWNER, "b1");
    const stale = withThreadCleanup({
      ...runtime,
      settleRejectedSession: () => Promise.resolve("stale"),
    });
    await stale.settleRejectedSession(SESSION);
    expect(port.clear).not.toHaveBeenCalled();

    const wrapped = withThreadCleanup(runtime);
    expect(withThreadCleanup(runtime)).toBe(wrapped);
    await expect(wrapped.settleRejectedSession(SESSION)).resolves.toBe("cleared");
    expect(port.clear).toHaveBeenCalledOnce();
    expect(data.size).toBe(0);
    expect(threadStoreFor(OWNER, "b1")).not.toBe(store);
  });
});

describe("意图预取票", () => {
  it("一次性：取走后再取为 null；有效期内只换一次", async () => {
    const exchange = vi.fn(() => Promise.resolve("t-1"));
    rememberPrefetchedTicket(OWNER, "b1", exchange);
    rememberPrefetchedTicket(OWNER, "b1", exchange);
    expect(exchange).toHaveBeenCalledOnce();
    await expect(takePrefetchedTicket(OWNER, "b1")).resolves.toBe("t-1");
    await expect(takePrefetchedTicket(OWNER, "b1")).resolves.toBeNull();
  });

  it("过期 / 换票失败 / 空票 → null（调用方现换）", async () => {
    vi.useFakeTimers();
    try {
      rememberPrefetchedTicket(OWNER, "b1", () => Promise.resolve("t-1"));
      vi.advanceTimersByTime(45_000);
      await expect(takePrefetchedTicket(OWNER, "b1")).resolves.toBeNull();
    } finally {
      vi.useRealTimers();
    }
    rememberPrefetchedTicket(OWNER, "b2", () => Promise.reject(new Error("offline")));
    await expect(takePrefetchedTicket(OWNER, "b2")).resolves.toBeNull();
    rememberPrefetchedTicket(OWNER, "b3", () => Promise.resolve(""));
    await expect(takePrefetchedTicket(OWNER, "b3")).resolves.toBeNull();
  });
});

describe("在途层与动作", () => {
  const controller = () => ({
    send: vi.fn(),
    react: vi.fn(async () => null),
    edit: vi.fn(async () => null),
    remove: vi.fn(async () => null),
    stop: vi.fn(),
    reconnect: vi.fn(),
  });

  it("在途层随会话 store 同生：同一 store 拿到同一份；值没变不写", () => {
    const store = threadStoreFor(OWNER, "b1");
    const liveStore = threadLiveStoreFor(store);
    expect(threadLiveStoreFor(store)).toBe(liveStore);
    const before = liveStore.getState().live;
    publishThreadLive(store, { busy: false, inflight: [] });
    expect(liveStore.getState().live).toBe(before);
    publishThreadLive(store, { busy: true });
    expect(liveStore.getState().live.busy).toBe(true);
  });

  it("换一份 controller 只注销自己那份", () => {
    const store = threadStoreFor(OWNER, "b1");
    const detach = attachThreadController(store, controller());
    const next = controller();
    attachThreadController(store, next);
    detach();
    expect(threadLiveStoreFor(store).getState().controller).toBe(next);
  });
});
