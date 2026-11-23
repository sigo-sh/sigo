// 待发送队列（ADR-0252 第 17 条，修订 ADR-0237 决策 6）：幂等去重、pending → confirmed、failed → 重试、
// 离线按序续发、副本持久化、服务端回显清队列。跑在真 store + 真 reducer + 内存副本端口上（假传输）。
import { afterEach, describe, expect, it, vi } from "vitest";

import { applyConversationFrame } from "../index";
import type { ConversationKey } from "../protocol/conversationKey";
import type { ConversationReplica } from "../state/conversationState";
import {
  bindConversationReplica,
  conversationStoreFor,
  dropOutgoing,
  dropRejectedOutgoing,
  enqueueOutgoing,
  flushNextOutgoing,
  flushOutgoing,
  forgetConversation,
  markOutgoingConfirmed,
  markOutgoingRejected,
  outgoingOf,
  publishConnected,
  resetConversationStoresForTest,
  retryFailedOutgoing,
  retryOutgoing,
} from "./conversationStore";
import type { ConversationReplicaPort } from "./replicaPort";

interface Msg {
  readonly id: string;
}

const OWNER = "u1@https://bot.test";
const KEY: ConversationKey = { source: "bot", id: "b1" };
const REPLICA_KEY = `${OWNER}/bot:b1`;
const msg = (id: string): Msg => ({ id });
const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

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

const storeFor = () => conversationStoreFor<Msg, string | null>(OWNER, KEY);
const enqueue = (store: ReturnType<typeof storeFor>, messageId: string) =>
  enqueueOutgoing(store, { messageId, queuedAt: 1, payload: { text: messageId } });

/** 假传输：按调用顺序记下 id；`fail` 里的 id 第一次抛错；成功即模拟服务端 ack（回显 / 确认）。 */
function transport(store: ReturnType<typeof storeFor>, fail: readonly string[] = []) {
  const failing = new Set(fail);
  const sent: string[] = [];
  const send = vi.fn(async (entry: { messageId: string }) => {
    sent.push(entry.messageId);
    if (failing.delete(entry.messageId)) throw new Error("network down");
    markOutgoingConfirmed(store, entry.messageId);
  });
  return { send, sent };
}

afterEach(() => resetConversationStoresForTest());

describe("幂等去重 + 副本持久化", () => {
  it("同一条消息重复入队只有一份；副本写入带 outbox，冷启动读回", async () => {
    const { port, data } = memoryPort();
    bindConversationReplica("bot", port);
    const store = storeFor();
    await flushMicrotasks();
    applyConversationFrame(store, {
      kind: "sync",
      mode: "reset",
      messages: [],
      version: 1,
      hasOlder: false,
      readBoundary: null,
    });

    enqueue(store, "m1");
    enqueue(store, "m1");
    expect(outgoingOf(store).map((entry) => entry.messageId)).toEqual(["m1"]);
    expect(outgoingOf(store)[0]).toMatchObject({ status: "pending", attempts: 0, error: null });
    expect(data.get(REPLICA_KEY)?.outbox?.map((entry) => entry.messageId)).toEqual(["m1"]);
    expect(port.write).toHaveBeenCalled();

    // 模拟杀进程：清掉内存注册表，重新从副本建 store
    resetConversationStoresForTest();
    bindConversationReplica("bot", port);
    const revived = storeFor();
    await flushMicrotasks();
    expect(outgoingOf(revived).map((entry) => entry.messageId)).toEqual(["m1"]);
    expect(revived.getState().conversation.syncState).toBe("syncing");
  });

  it("读副本期间入队的消息不被副本覆盖，读完后补写进副本", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { port, data } = memoryPort({
      [REPLICA_KEY]: {
        version: 2,
        messages: [msg("a1")],
        hasOlder: false,
        readingAnchor: null,
        outbox: [],
      },
    });
    const gatedPort: ConversationReplicaPort<Msg> = {
      ...port,
      read: vi.fn(async () => {
        await gate;
        return data.get(REPLICA_KEY) ?? null;
      }),
    };
    bindConversationReplica("bot", gatedPort);
    const store = storeFor();
    enqueue(store, "m1");
    release();
    await flushMicrotasks();
    expect(outgoingOf(store).map((entry) => entry.messageId)).toEqual(["m1"]);
    expect(data.get(REPLICA_KEY)?.outbox?.map((entry) => entry.messageId)).toEqual(["m1"]);
  });

  it("副本里已确认的条目不恢复；消息已在副本里的条目也不重发", async () => {
    const { port } = memoryPort({
      [REPLICA_KEY]: {
        version: 2,
        messages: [msg("m2")],
        hasOlder: false,
        readingAnchor: null,
        outbox: [
          {
            messageId: "m1",
            status: "confirmed",
            queuedAt: 1,
            attempts: 1,
            error: null,
            payload: null,
          },
          {
            messageId: "m2",
            status: "pending",
            queuedAt: 1,
            attempts: 1,
            error: null,
            payload: null,
          },
        ],
      },
    });
    bindConversationReplica("bot", port);
    const store = storeFor();
    await flushMicrotasks();
    expect(outgoingOf(store)).toEqual([]);
  });
});

describe("pending → confirmed 与服务端回显", () => {
  it("发送成功 → confirmed；服务端回显同 id 后清出队列", async () => {
    const store = storeFor();
    publishConnected(store, true);
    enqueue(store, "m1");
    const fake = transport(store);
    await expect(flushNextOutgoing(store, fake.send)).resolves.toBe("sent");
    expect(fake.sent).toEqual(["m1"]);
    expect(outgoingOf(store)).toMatchObject([
      { messageId: "m1", status: "confirmed", attempts: 1 },
    ]);

    applyConversationFrame(store, {
      kind: "delta",
      messages: [msg("m1")],
      version: 2,
    });
    expect(outgoingOf(store)).toEqual([]);
  });

  it("回显先到时，迟到的发送成功不再复活队列（同 id 已不在队列）", async () => {
    const store = storeFor();
    publishConnected(store, true);
    enqueue(store, "m1");
    applyConversationFrame(store, { kind: "delta", messages: [msg("m1")], version: 2 });
    const fake = transport(store);
    await expect(flushNextOutgoing(store, fake.send)).resolves.toBe("idle");
    expect(fake.send).not.toHaveBeenCalled();
    expect(outgoingOf(store)).toEqual([]);
  });

  it("发出但服务端还没确认：保持 pending，不重发也不越过它；确认后才发下一条", async () => {
    const store = storeFor();
    publishConnected(store, true);
    enqueue(store, "m1");
    enqueue(store, "m2");
    const sent: string[] = [];
    const noAck = vi.fn(async (entry: { messageId: string }) => {
      sent.push(entry.messageId);
    });

    await expect(flushNextOutgoing(store, noAck)).resolves.toBe("sent");
    expect(outgoingOf(store)[0]).toMatchObject({ messageId: "m1", status: "pending", attempts: 1 });
    await expect(flushOutgoing(store, noAck)).resolves.toBe(0);
    expect(sent).toEqual(["m1"]);

    markOutgoingConfirmed(store, "m1");
    await expect(flushOutgoing(store, noAck)).resolves.toBe(1);
    expect(sent).toEqual(["m1", "m2"]);
  });
});

describe("failed → 重试", () => {
  it("队首失败即停：标 failed 记原因，后面的不越过它；重试复用同一 id", async () => {
    const store = storeFor();
    publishConnected(store, true);
    enqueue(store, "m1");
    enqueue(store, "m2");
    const fake = transport(store, ["m1"]);

    await expect(flushOutgoing(store, fake.send)).resolves.toBe(0);
    expect(fake.sent).toEqual(["m1"]);
    expect(outgoingOf(store)).toMatchObject([
      { messageId: "m1", status: "failed", attempts: 1, error: "network down" },
      { messageId: "m2", status: "pending", attempts: 0 },
    ]);

    await expect(flushOutgoing(store, fake.send)).resolves.toBe(0);
    expect(fake.sent).toEqual(["m1"]);

    retryOutgoing(store, "m1");
    await expect(flushOutgoing(store, fake.send)).resolves.toBe(2);
    expect(fake.sent).toEqual(["m1", "m1", "m2"]);
    expect(outgoingOf(store).map((entry) => [entry.messageId, entry.status])).toEqual([
      ["m1", "confirmed"],
      ["m2", "confirmed"],
    ]);
    expect(outgoingOf(store).map((entry) => entry.attempts)).toEqual([2, 1]);
  });

  it("丢弃一条后队尾续发", async () => {
    const store = storeFor();
    publishConnected(store, true);
    enqueue(store, "m1");
    enqueue(store, "m2");
    dropOutgoing(store, "m1");
    const fake = transport(store);
    await expect(flushOutgoing(store, fake.send)).resolves.toBe(1);
    expect(fake.sent).toEqual(["m2"]);
  });
});

describe("策略性拒收（终态，SIGLA-2226）", () => {
  it("拒收是终态：不挡队尾、重连不重排、手动重试无效", async () => {
    const store = storeFor();
    publishConnected(store, true);
    enqueue(store, "m1");
    enqueue(store, "m2");
    markOutgoingRejected(store, "m1", "BLOCKED");
    expect(outgoingOf(store)).toMatchObject([
      { messageId: "m1", status: "rejected", error: "BLOCKED" },
      { messageId: "m2", status: "pending" },
    ]);

    // 拒收的那条不挡后面的消息
    const fake = transport(store);
    await expect(flushOutgoing(store, fake.send)).resolves.toBe(1);
    expect(fake.sent).toEqual(["m2"]);

    // 断线重连不该把拒收的重新排队（「屏蔽期间的消息永不补送」）
    publishConnected(store, false);
    publishConnected(store, true);
    expect(retryFailedOutgoing(store)).toBe(0);
    retryOutgoing(store, "m1");
    expect(outgoingOf(store)[0]).toMatchObject({ messageId: "m1", status: "rejected" });
    await expect(flushOutgoing(store, fake.send)).resolves.toBe(0);
    expect(fake.sent).toEqual(["m2"]);
  });

  it("清空未送达的条目：只丢 rejected，pending / failed / confirmed 不动", () => {
    const store = storeFor();
    enqueue(store, "m1");
    enqueue(store, "m2");
    enqueue(store, "m3");
    markOutgoingRejected(store, "m1", "BLOCKED");
    markOutgoingRejected(store, "m3", "DM_SUSPENDED");
    dropRejectedOutgoing(store);
    expect(outgoingOf(store).map((entry) => [entry.messageId, entry.status])).toEqual([
      ["m2", "pending"],
    ]);
  });

  it("拒收落进本地副本：冷启动后仍是拒收，不会被当 pending 续发", async () => {
    const { port, data } = memoryPort();
    bindConversationReplica("bot", port);
    const store = storeFor();
    await flushMicrotasks();
    applyConversationFrame(store, {
      kind: "sync",
      mode: "reset",
      messages: [],
      version: 1,
      hasOlder: false,
      readBoundary: null,
    });
    enqueue(store, "m1");
    markOutgoingRejected(store, "m1", "PEER_DEACTIVATED");
    expect(data.get(REPLICA_KEY)?.outbox).toMatchObject([{ messageId: "m1", status: "rejected" }]);

    resetConversationStoresForTest();
    bindConversationReplica("bot", port);
    const revived = storeFor();
    await flushMicrotasks();
    publishConnected(revived, true);
    const fake = transport(revived);
    await expect(flushOutgoing(revived, fake.send)).resolves.toBe(0);
    expect(fake.sent).toEqual([]);
    expect(outgoingOf(revived)).toMatchObject([{ messageId: "m1", status: "rejected" }]);
  });
});

describe("离线排队、恢复后按序续发", () => {
  it("离线时不发；恢复后从队首按入队顺序发完；传输错误打断顺序", async () => {
    const store = storeFor();
    enqueue(store, "m1");
    enqueue(store, "m2");
    enqueue(store, "m3");
    const fake = transport(store);

    await expect(flushOutgoing(store, fake.send)).resolves.toBe(0);
    expect(fake.send).not.toHaveBeenCalled();

    publishConnected(store, true);
    await expect(flushOutgoing(store, fake.send)).resolves.toBe(3);
    expect(fake.sent).toEqual(["m1", "m2", "m3"]);
  });

  it("传输中途断线：剩下的保持 pending，重连后接着发", async () => {
    const store = storeFor();
    publishConnected(store, true);
    enqueue(store, "m1");
    enqueue(store, "m2");
    enqueue(store, "m3");
    const fake = transport(store, ["m2"]);

    await expect(flushOutgoing(store, fake.send)).resolves.toBe(1);
    publishConnected(store, false);
    await expect(flushOutgoing(store, fake.send)).resolves.toBe(0);
    expect(fake.sent).toEqual(["m1", "m2"]);

    retryOutgoing(store, "m2");
    publishConnected(store, true);
    await expect(flushOutgoing(store, fake.send)).resolves.toBe(2);
    expect(fake.sent).toEqual(["m1", "m2", "m2", "m3"]);
  });
});

describe("并发与清理", () => {
  it("同一条在飞时不重复发（busy）", async () => {
    const store = storeFor();
    publishConnected(store, true);
    enqueue(store, "m1");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const send = vi.fn(() => gate);
    const first = flushNextOutgoing(store, send);
    await expect(flushNextOutgoing(store, send)).resolves.toBe("busy");
    release();
    await expect(first).resolves.toBe("sent");
    expect(send).toHaveBeenCalledOnce();
  });

  it("会话被删：内存队列与副本一起清", async () => {
    const { port, data } = memoryPort();
    bindConversationReplica("bot", port);
    const store = storeFor();
    await flushMicrotasks();
    applyConversationFrame(store, {
      kind: "sync",
      mode: "reset",
      messages: [],
      version: 1,
      hasOlder: false,
      readBoundary: null,
    });
    enqueue(store, "m1");
    expect(data.get(REPLICA_KEY)?.outbox).toHaveLength(1);
    await forgetConversation(OWNER, KEY);
    expect(port.remove).toHaveBeenCalledWith(OWNER, "bot:b1");
    expect(data.has(REPLICA_KEY)).toBe(false);
    expect(outgoingOf(store)).toHaveLength(1); // 旧 store 不再可达，但对象本身不强改
  });
});
