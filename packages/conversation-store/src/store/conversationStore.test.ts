// 外置会话 store（ADR-0237，承 SIGLA-1897）：副本读写、四种清除时机、连接器驱动、分页游标丢失。
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ConversationKey } from "../protocol/conversationKey";
import {
  ConversationCursorLostError,
  type ConversationConnector,
  type ConversationFrameSink,
} from "../protocol/syncProtocol";
import type { ConversationReplica } from "../state/conversationState";
import {
  applyConversationFrame,
  attachConnector,
  bindConversationReplica,
  conversationStoreFor,
  forgetConversation,
  loadOlderConversation,
  markConversationRead,
  observeConversationOwner,
  publishConnected,
  resetConversationStoresForTest,
  saveReadingAnchor,
  startConversationSync,
} from "./conversationStore";
import type { ConversationReplicaPort } from "./replicaPort";

interface Msg {
  readonly id: string;
}
type Boundary = string | null;
const msg = (id: string): Msg => ({ id });

/** 内存版副本端口：记下每次调用。 */
function memoryPort(seed: Record<string, ConversationReplica<Msg>> = {}) {
  const data = new Map(Object.entries(seed));
  const port: ConversationReplicaPort<Msg> = {
    read: vi.fn((owner: string, conversation: string) =>
      Promise.resolve(data.get(`${owner}/${conversation}`) ?? null),
    ),
    write: vi.fn((owner: string, conversation: string, replica: ConversationReplica<Msg>) => {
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

const OWNER = "u1@https://bot.test";
const B1: ConversationKey = { source: "bot", id: "b1" };
const REPLICA: ConversationReplica<Msg> = {
  version: 3,
  messages: [msg("a1")],
  hasOlder: false,
  readingAnchor: null,
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const storeFor = (key: ConversationKey) => conversationStoreFor<Msg, Boundary>(OWNER, key);

afterEach(() => resetConversationStoresForTest());

describe("会话 store × 本地副本", () => {
  it("同一所有者 × 会话只建一份；没有副本端口直接 syncing", () => {
    const store = storeFor(B1);
    expect(storeFor(B1)).toBe(store);
    expect(store.getState().conversation.syncState).toBe("syncing");
  });

  it("有副本：hydrating → 读到副本 syncing（只读不回写）→ 同步帧后写回最近内容", async () => {
    const { port, data } = memoryPort({ [`${OWNER}/bot:b1`]: REPLICA });
    bindConversationReplica("bot", port);
    const store = storeFor(B1);
    expect(store.getState().conversation.syncState).toBe("hydrating");
    await flush();
    expect(store.getState().conversation).toMatchObject({ syncState: "syncing", version: 3 });
    expect(port.write).not.toHaveBeenCalled();

    applyConversationFrame(store, {
      kind: "sync",
      mode: "delta",
      messages: [msg("a2")],
      version: 5,
      readBoundary: null,
    });
    expect(data.get(`${OWNER}/bot:b1`)).toMatchObject({
      version: 5,
      messages: [msg("a1"), msg("a2")],
    });

    saveReadingAnchor(store, { messageId: "a1", offset: 4 });
    expect(data.get(`${OWNER}/bot:b1`)?.readingAnchor).toEqual({ messageId: "a1", offset: 4 });
  });

  it("副本端口按来源分：社交没绑端口时 dm 会话直接 syncing，bot 照读副本", async () => {
    const { port } = memoryPort();
    bindConversationReplica("bot", port);
    expect(
      conversationStoreFor<Msg, number>(OWNER, { source: "dm", id: "c1" }).getState().conversation
        .syncState,
    ).toBe("syncing");
    expect(storeFor(B1).getState().conversation.syncState).toBe("hydrating");
    await flush();
    expect(port.read).toHaveBeenCalledWith(OWNER, "bot:b1");
  });

  it("副本读不出（密钥失效 / 损坏）按没有副本处理，照常等同步", async () => {
    const { port } = memoryPort();
    vi.mocked(port.read).mockRejectedValueOnce(new Error("bad key"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    bindConversationReplica("bot", port);
    const store = storeFor(B1);
    await flush();
    expect(store.getState().conversation).toMatchObject({ syncState: "syncing", messages: [] });
  });
});

describe("四种清除时机都会清副本（ADR-0230 §4）", () => {
  async function seeded() {
    const { port, data } = memoryPort({
      [`${OWNER}/bot:b1`]: REPLICA,
      [`${OWNER}/bot:b2`]: REPLICA,
    });
    bindConversationReplica("bot", port);
    const store = storeFor(B1);
    await flush();
    return { port, data, store };
  }

  it("一条会话没了：只清这一条的副本与内存 store", async () => {
    const { port, data, store } = await seeded();
    await forgetConversation(OWNER, B1);
    expect(port.remove).toHaveBeenCalledWith(OWNER, "bot:b1");
    expect(data.has(`${OWNER}/bot:b1`)).toBe(false);
    expect(data.has(`${OWNER}/bot:b2`)).toBe(true);
    expect(storeFor(B1)).not.toBe(store);
  });

  it("登出：所有者变成 null 即全清（每个已绑定来源的端口都清）", async () => {
    const { port, data } = await seeded();
    const social = memoryPort();
    bindConversationReplica("dm", social.port);
    await observeConversationOwner(OWNER);
    expect(port.clear).not.toHaveBeenCalled();
    await observeConversationOwner(null);
    expect(port.clear).toHaveBeenCalledOnce();
    expect(social.port.clear).toHaveBeenCalledOnce();
    expect(data.size).toBe(0);
  });

  it("切换账户：所有者 A → B 即全清；进程内首次观察到某所有者（冷启动）不清", async () => {
    const { port, store } = await seeded();
    await observeConversationOwner(OWNER);
    await observeConversationOwner(OWNER);
    expect(port.clear).not.toHaveBeenCalled();
    await observeConversationOwner("u2@https://bot.test");
    expect(port.clear).toHaveBeenCalledOnce();
    expect(storeFor(B1)).not.toBe(store);
  });

  it("冷启动就是登出态：清掉上次留下的副本（端口先绑、store 还没建）", async () => {
    const { port } = memoryPort({ [`${OWNER}/bot:b1`]: REPLICA });
    bindConversationReplica("bot", port);
    await observeConversationOwner(null);
    expect(port.clear).toHaveBeenCalledOnce();
  });

  it("清掉之后，旧 store 上迟到的帧不再写回副本", async () => {
    const { port, store } = await seeded();
    await forgetConversation(OWNER, B1);
    applyConversationFrame(store, {
      kind: "sync",
      mode: "reset",
      messages: [msg("late")],
      version: 9,
      hasOlder: false,
      readBoundary: null,
    });
    expect(port.write).not.toHaveBeenCalled();
  });
});

describe("连接器契约（握手 / loadOlder / markRead）", () => {
  function fakeConnector() {
    type Connector = ConversationConnector<Msg, Boundary>;
    let sink: ConversationFrameSink<Msg, Boundary> | null = null;
    const close = vi.fn();
    const handshake = vi.fn<Connector["handshake"]>((_since, s) => {
      sink = s;
      return close;
    });
    const loadOlder = vi.fn<Connector["loadOlder"]>();
    const markRead = vi.fn<Connector["markRead"]>(() => Promise.resolve());
    const connector = { handshake, loadOlder, markRead };
    return { connector, close, sink: () => sink! };
  }

  it("握手等副本读完、带副本游标；帧与连接状态回流 store；停止后不再进帧", async () => {
    const { port } = memoryPort({ [`${OWNER}/bot:b1`]: REPLICA });
    bindConversationReplica("bot", port);
    const store = storeFor(B1);
    const { connector, close, sink } = fakeConnector();
    const stop = startConversationSync(store, connector);
    expect(connector.handshake).not.toHaveBeenCalled();
    await flush();
    expect(connector.handshake).toHaveBeenCalledWith(
      { lastMessageId: "a1", version: 3 },
      expect.anything(),
    );
    expect(store.getState().connector).toBe(connector);

    sink().onConnected(true);
    sink().onFrame({ kind: "delta", messages: [msg("a2")], version: 4 });
    expect(store.getState().connected).toBe(true);
    expect(store.getState().conversation.messages).toEqual([msg("a1"), msg("a2")]);

    stop();
    expect(close).toHaveBeenCalledOnce();
    sink().onFrame({ kind: "delta", messages: [msg("a3")], version: 5 });
    expect(store.getState().conversation.messages).toEqual([msg("a1"), msg("a2")]);
    expect(store.getState()).toMatchObject({ connected: false, connector: null });
  });

  it("没有副本 → 握手不带 since", async () => {
    const store = storeFor(B1);
    const { connector } = fakeConnector();
    startConversationSync(store, connector);
    await flush();
    expect(connector.handshake).toHaveBeenCalledWith(null, expect.anything());
  });

  it("loadOlder：最早一条之前的 50 条前插；游标丢失 → 作废游标、回 cursor_lost", async () => {
    const store = storeFor(B1);
    const { connector } = fakeConnector();
    attachConnector(store, connector);
    applyConversationFrame(store, {
      kind: "sync",
      mode: "reset",
      messages: [msg("m3"), msg("m4")],
      version: 5,
      hasOlder: true,
      readBoundary: null,
    });
    connector.loadOlder.mockResolvedValueOnce({ messages: [msg("m1"), msg("m2")], hasOlder: true });
    await expect(loadOlderConversation(store)).resolves.toBe("loaded");
    expect(connector.loadOlder).toHaveBeenCalledWith(msg("m3"), 50);
    expect(store.getState().conversation.messages.map((m) => m.id)).toEqual([
      "m1",
      "m2",
      "m3",
      "m4",
    ]);

    connector.loadOlder.mockRejectedValueOnce(new ConversationCursorLostError());
    await expect(loadOlderConversation(store)).resolves.toBe("cursor_lost");
    expect(store.getState().conversation.cursorValid).toBe(false);
    expect(store.getState().loadingOlder).toBe(false);
  });

  it("没有更早的 / 没挂连接器 → skipped；markRead 把 store 里那条消息交给连接器，不在 store 的不写", async () => {
    const store = storeFor(B1);
    await expect(loadOlderConversation(store)).resolves.toBe("skipped");
    const { connector } = fakeConnector();
    attachConnector(store, connector);
    applyConversationFrame(store, { kind: "delta", messages: [msg("m9")], version: 1 });
    await markConversationRead(store, "m9");
    expect(connector.markRead).toHaveBeenCalledWith(msg("m9"));
    await markConversationRead(store, "ghost");
    expect(connector.markRead).toHaveBeenCalledOnce();
  });

  it("连接开着时换一份连接器，连接状态不丢（否则发送被静默吞掉）", () => {
    const store = storeFor(B1);
    publishConnected(store, true);
    const first = fakeConnector().connector;
    const detach = attachConnector(store, first);
    detach();
    const next = fakeConnector().connector;
    attachConnector(store, next);
    expect(store.getState().connector).toBe(next);
    expect(store.getState().connected).toBe(true);
  });
});
