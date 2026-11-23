// 私信切入点 2（SIGLA-2134）：headless 连接器契约，跑在 `/testing` 门的内存假私信上（真 schema + 真同步判定 + 假传输）。
// 覆盖待发送队列（乐观、失败重试、离线按序续发、幂等）、收件箱游标续传、分区。
import { afterEach, describe, expect, it, vi } from "vitest";

import { chatTextOf, plainTextOf } from "@sigla/chat-kernel";
import {
  conversationHydrated,
  conversationStoreFor,
  dropOutgoing,
  resetConversationStoresForTest,
  retryOutgoing,
  type ConversationReplica,
  type ConversationReplicaPort,
} from "@sigla/conversation-store";

import { directChatMessagesOf } from "../../application/dm/directChatView";
import {
  resumeDirectOutgoing,
  sendDirectText,
  type DmStore,
} from "../../application/dm/dmOutgoing";
import { dmRequestStateOf, type DmMembersView } from "../../application/dm/dmRequestState";
import {
  inboxEntryUnreadCount,
  inboxFoldersOf,
  visibleInboxEntries,
} from "../../application/inbox/inboxState";
import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import { createFakeDirectConversation } from "../../testing/fakeDirectConversation";
import { createSocialInboxConnector } from "../inbox/SocialInboxConnector";
import { createSocialRuntime } from "../socialRuntime";
import { channelConversationKey } from "./DirectConversationConnector";
import { startDirectConversation } from "./directConversationSync";

const A = "user-a";
const B = "user-b";
let ids = 0;
const ulid = () => `01KS1G1A2134${String(++ids).padStart(14, "0")}`;

afterEach(() => resetConversationStoresForTest());

function setup(mode: "direct" | "request" = "direct") {
  const fake = createFakeDirectConversation({ a: A, b: B, mode });
  const join = (userId: string) => {
    const client = fake.clientFor(userId);
    const store: DmStore = conversationStoreFor<ChannelMessageView, number>(
      userId,
      channelConversationKey("dm", fake.conversationId),
    );
    const stop = startDirectConversation(store, client.conversations, fake.conversationId);
    const send = (text: string, messageId = ulid()) =>
      sendDirectText(store, client.conversations, fake.conversationId, {
        messageId,
        text,
        queuedAt: Date.now(),
      });
    // 气泡上「重试」的用户路径（同 `useDirectConversation.retry`）：重排 + 立刻按序续发。
    const retry = (messageId: string) => {
      retryOutgoing(store, messageId);
      resumeDirectOutgoing(store, client.conversations, fake.conversationId);
    };
    // 气泡上「Delete」的用户路径（同 `useDirectConversation.deleteUndelivered`）：只删本地，不碰服务端。
    const deleteUndelivered = (messageId: string) => dropOutgoing(store, messageId);
    // 统一视图 → 本契约既有的断言形状（status 用旧词表，正文取纯文字）。
    const items = () =>
      directChatMessagesOf(store.getState(), { selfId: userId, linksEnabled: true }).map(
        (message) => {
          const text = chatTextOf(message);
          return {
            id: message.id,
            senderId: message.author.id,
            body: text === null ? null : plainTextOf(text),
            seq: message.seq,
            status:
              message.status === "rejected"
                ? "undelivered"
                : message.status === "sending"
                  ? "pending"
                  : message.status,
            undeliveredReason: message.statusReason,
          };
        },
      );
    return { client, store, stop, send, retry, deleteUndelivered, items };
  };
  return { fake, join };
}

describe("待发送队列", () => {
  it("乐观：发出前就以 pending 出现，ack / 回显后成为已发送，对方实时收到", async () => {
    const { join } = setup();
    const a = join(A);
    const b = join(B);
    expect(a.send("gm")).toBe(true);
    expect(a.items().map((i) => [i.body, i.status])).toContainEqual(["gm", expect.any(String)]);
    await vi.waitFor(() => expect(a.items()).toMatchObject([{ body: "gm", status: "sent" }]));
    expect(b.items()).toMatchObject([{ body: "gm", senderId: A, status: "sent" }]);
    expect(a.store.getState().conversation.outbox.filter((e) => e.status === "pending")).toEqual(
      [],
    );
  });

  it("空白正文不入队", () => {
    const { join } = setup();
    expect(join(A).send("   ")).toBe(false);
  });

  it("失败标 failed 并挡住队尾；重连后按序重发、对方不重复", async () => {
    const { fake, join } = setup();
    const a = join(A);
    const b = join(B);
    fake.failSends(A, 1);
    a.send("first");
    await vi.waitFor(() => expect(a.items()).toMatchObject([{ body: "first", status: "failed" }]));
    a.send("second");
    await Promise.resolve();
    expect(a.items().map((i) => i.status)).toEqual(["failed", "pending"]);
    expect(fake.messages()).toEqual([]);
    fake.setOnline(A, false);
    fake.setOnline(A, true);
    await vi.waitFor(() => expect(fake.messages().map((m) => m.body)).toEqual(["first", "second"]));
    await vi.waitFor(() => expect(b.items().map((i) => i.body)).toEqual(["first", "second"]));
    await vi.waitFor(() => expect(a.items().every((i) => i.status === "sent")).toBe(true));
  });

  it("屏蔽 / 注销的策略拒收：线程留「未送达」，不进重连补送，重试也发不出去", async () => {
    const { fake, join } = setup();
    const a = join(A);
    fake.failSends(A, 1, "BLOCKED");
    a.send("sent while blocked");
    // 不静默消失：这条以「未送达」留在本人线程里，理由不区分屏蔽 / 注销（ADR-0252 §2 隐私口径）。
    await vi.waitFor(() =>
      expect(a.items()).toMatchObject([
        {
          body: "sent while blocked",
          status: "undelivered",
          undeliveredReason: "peer-unreachable",
        },
      ]),
    );
    // 重连不把策略拒收的那条当网络失败补送（「屏蔽期间的消息永不补送」）。
    fake.setOnline(A, false);
    fake.setOnline(A, true);
    await Promise.resolve();
    expect(fake.messages()).toEqual([]);
    expect(a.items()).toMatchObject([{ status: "undelivered" }]);
    // 点重试也发不出去：终态不因重试翻回 pending。
    a.retry(a.items()[0]!.id);
    await Promise.resolve();
    expect(fake.messages()).toEqual([]);
    expect(a.items()).toMatchObject([{ status: "undelivered" }]);
  });

  it("本人被运营撤权（DM_SUSPENDED）同样留「未送达」、不续发、不给重试", async () => {
    const { fake, join } = setup();
    const a = join(A);
    fake.failSends(A, 1, "DM_SUSPENDED");
    a.send("while suspended");
    await vi.waitFor(() =>
      expect(a.items()).toMatchObject([
        { body: "while suspended", status: "undelivered", undeliveredReason: "message-rejected" },
      ]),
    );
    fake.setOnline(A, false);
    fake.setOnline(A, true);
    await Promise.resolve();
    expect(fake.messages()).toEqual([]);
    a.retry(a.items()[0]!.id);
    await Promise.resolve();
    expect(fake.messages()).toEqual([]);
    expect(a.items()).toMatchObject([{ status: "undelivered" }]);
  });

  it("未送达的条目可以只删本地（对齐撤回 / 清空口径）", async () => {
    const { fake, join } = setup();
    const a = join(A);
    fake.failSends(A, 1, "BLOCKED");
    a.send("blocked probe");
    await vi.waitFor(() => expect(a.items()).toMatchObject([{ status: "undelivered" }]));

    a.deleteUndelivered(a.items()[0]!.id);
    expect(a.items()).toEqual([]);
    // 只删本地：不补发、不产生任何服务端写入。
    expect(fake.messages()).toEqual([]);
  });

  it("对方注销 / 密钥命中的拒收同样留「未送达」，理由不指向对方", async () => {
    const { fake, join } = setup();
    const a = join(A);
    fake.failSends(A, 1, "PEER_DEACTIVATED");
    a.send("to a deactivated user");
    await vi.waitFor(() =>
      expect(a.items()).toMatchObject([{ body: "to a deactivated user", status: "undelivered" }]),
    );
    fake.failSends(A, 1, "SECRET_IN_MESSAGE");
    a.send("looks like a key");
    await vi.waitFor(() =>
      expect(a.items()).toMatchObject([
        { status: "undelivered" },
        { body: "looks like a key", status: "undelivered", undeliveredReason: "message-rejected" },
      ]),
    );
    expect(fake.messages()).toEqual([]);
  });

  it("离线时排队，恢复后按发送顺序送达", async () => {
    const { fake, join } = setup();
    const a = join(A);
    fake.setOnline(A, false);
    a.send("one");
    a.send("two");
    a.send("three");
    expect(a.items().map((i) => i.status)).toEqual(["pending", "pending", "pending"]);
    fake.setOnline(A, true);
    await vi.waitFor(() =>
      expect(fake.messages().map((m) => m.body)).toEqual(["one", "two", "three"]),
    );
  });

  it("同一 messageId 入队两次只发一条（幂等）", async () => {
    const { fake, join } = setup();
    const a = join(A);
    const id = ulid();
    a.send("once", id);
    a.send("once", id);
    await vi.waitFor(() => expect(fake.messages()).toHaveLength(1));
    await vi.waitFor(() => expect(a.items()).toHaveLength(1));
  });
});

describe("已读回执与正在输入（SIGLA-2136）", () => {
  it("对方读过实时可见；发出与显式停止都会清输入态；TTL 带失效时刻", async () => {
    const { fake, join } = setup();
    const a = join(A);
    const b = join(B);
    const reads: { userId: string; seq: number; visible: boolean }[] = [];
    const peerReads: { userId: string; seq: number; visible: boolean }[] = [];
    const typing: { userId: string; typing: boolean; expiresAt: string | null }[] = [];
    const stopObserve = a.client.conversations.observe(fake.conversationId, {
      onRead: (frame) => reads.push(frame),
      onTyping: (frame) => typing.push(frame),
      onMembers: () => undefined,
    });
    const stopPeerObserve = b.client.conversations.observe(fake.conversationId, {
      onRead: (frame) => peerReads.push(frame),
      onTyping: () => undefined,
      onMembers: () => undefined,
    });

    // A 发出 → 发送者已读推到这条，B 端随后读到会回传。
    a.send("gm");
    await vi.waitFor(() => expect(b.items().map((i) => i.body)).toEqual(["gm"]));
    await vi.waitFor(() =>
      expect(peerReads.some((r) => r.userId === A && r.seq === 1 && r.visible)).toBe(true),
    );

    await b.client.conversations.markRead(fake.conversationId, 1);
    await vi.waitFor(() =>
      expect(reads.some((r) => r.userId === B && r.seq === 1 && r.visible)).toBe(true),
    );

    // 正在输入：全量替换，带 30 秒失效时刻；发出消息即清。
    await b.client.conversations.setTyping(fake.conversationId, true);
    await vi.waitFor(() =>
      expect(typing.find((t) => t.userId === B && t.typing)).toMatchObject({
        userId: B,
        typing: true,
      }),
    );
    const active = typing.find((t) => t.userId === B && t.typing);
    expect(Date.parse(active?.expiresAt ?? "") - Date.now()).toBeLessThanOrEqual(30_000);
    b.send("hi");
    await vi.waitFor(() =>
      expect(typing.some((t) => t.userId === B && !t.typing && t.expiresAt === null)).toBe(true),
    );

    stopObserve();
    stopPeerObserve();
  });
});

describe("本地副本（ADR-0230 / ADR-0252 第 17 条）", () => {
  it("壳注入的端口随 runtime 绑到 dm 来源：离线排队落盘，冷启动读回并按序续发", async () => {
    const saved = new Map<string, ConversationReplica<ChannelMessageView>>();
    const port: ConversationReplicaPort<ChannelMessageView> = {
      read: async (owner, conversation) => saved.get(`${owner}\n${conversation}`) ?? null,
      write: async (owner, conversation, replica) => {
        saved.set(`${owner}\n${conversation}`, replica);
      },
      remove: async (owner, conversation) => {
        saved.delete(`${owner}\n${conversation}`);
      },
      clear: async () => saved.clear(),
    };
    // 装配根注入副本端口：建 runtime 即把 `dm` 来源绑到它（与 Bot 线程的 `bot` 来源并列）
    createSocialRuntime({ dm: null, replica: port, groups: null });
    const fake = createFakeDirectConversation({ a: A, b: B });
    const before = conversationStoreFor<ChannelMessageView, number>(
      A,
      channelConversationKey("dm", fake.conversationId),
    );
    const stopBefore = startDirectConversation(
      before,
      fake.clientFor(A).conversations,
      fake.conversationId,
    );
    // 先连上完成一次同步（副本要版本号才落盘），再断网排队
    await vi.waitFor(() => expect(before.getState().conversation.syncState).toBe("synced"));
    fake.setOnline(A, false);
    sendDirectText(before, fake.clientFor(A).conversations, fake.conversationId, {
      messageId: ulid(),
      text: "queued while offline",
      queuedAt: Date.now(),
    });
    // 离线：队列留在本地，副本落盘
    await vi.waitFor(() => expect(before.getState().conversation.outbox).toHaveLength(1));
    await vi.waitFor(() => expect(saved.size).toBe(1));
    stopBefore();

    // 「杀进程」：内存 store 与注册表全清（副本端口由装配根重新注入）
    resetConversationStoresForTest();
    createSocialRuntime({ dm: null, replica: port, groups: null });
    fake.setOnline(A, true);
    const after = conversationStoreFor<ChannelMessageView, number>(
      A,
      channelConversationKey("dm", fake.conversationId),
    );
    // 冷启动先读副本：待发送队列还在（同一 messageId、正文一致）
    await conversationHydrated(after);
    expect(after.getState().conversation.outbox).toHaveLength(1);
    expect(after.getState().conversation.outbox[0]?.payload).toMatchObject({
      body: "queued while offline",
    });
    // 连上后续发，只发一条
    const stopAfter = startDirectConversation(
      after,
      fake.clientFor(A).conversations,
      fake.conversationId,
    );
    await vi.waitFor(() =>
      expect(fake.messages().map((m) => m.body)).toEqual(["queued while offline"]),
    );
    await vi.waitFor(() => expect(fake.messages()).toHaveLength(1));
    stopAfter();
  });
});

describe("收件箱连接器", () => {
  it("投递后对方列表出现该会话（预览 + 未读，primary 分区）；已读后未读清零", async () => {
    const { fake, join } = setup();
    const a = join(A);
    const inboxB = createSocialInboxConnector(fake.clientFor(B).inbox, B);
    const release = inboxB.retain();
    expect(inboxB.getSnapshot()).toMatchObject({ synced: true, connected: true });
    expect(visibleInboxEntries(inboxB.getSnapshot())).toEqual([]);
    a.send("hello");
    await vi.waitFor(() => expect(fake.messages()).toHaveLength(1));
    fake.deliver();
    expect(visibleInboxEntries(inboxB.getSnapshot())).toMatchObject([
      { peerId: A, preview: "hello", unreadCount: 1, folder: "primary" },
    ]);
    const message = fake.messages()[0];
    if (!message) throw new Error("no message");
    await fake.clientFor(B).conversations.markRead(fake.conversationId, message.seq);
    fake.deliver();
    expect(visibleInboxEntries(inboxB.getSnapshot())[0]?.unreadCount).toBe(0);
    release();
  });

  it("断线后带 rev 续传：只补差量；收件箱暂不可达时最终一致", async () => {
    const { fake, join } = setup();
    const a = join(A);
    const inboxB = createSocialInboxConnector(fake.clientFor(B).inbox, B);
    const release = inboxB.retain();
    a.send("one");
    await vi.waitFor(() => expect(fake.messages()).toHaveLength(1));
    fake.deliver();
    const revBefore = inboxB.getSnapshot().rev;
    fake.setOnline(B, false);
    a.send("two");
    await vi.waitFor(() => expect(fake.messages()).toHaveLength(2));
    fake.deliver({ unreachable: [B] });
    expect(visibleInboxEntries(inboxB.getSnapshot())[0]?.preview).toBe("one");
    fake.deliver({ nowMs: Date.parse("2026-11-08T01:00:00.000Z") });
    fake.setOnline(B, true);
    const snapshot = inboxB.getSnapshot();
    expect(snapshot.rev).toBeGreaterThan(revBefore ?? 0);
    expect(visibleInboxEntries(snapshot)).toMatchObject([{ preview: "two", unreadCount: 2 }]);
    release();
  });
});

describe("消息请求（SIGLA-2137）", () => {
  function watchMembers(
    client: ReturnType<ReturnType<typeof setup>["fake"]["clientFor"]>,
    id: string,
  ) {
    let latest: DmMembersView | null = null;
    const stop = client.conversations.observe(id, {
      onRead: () => undefined,
      onTyping: () => undefined,
      onMembers: (frame) => {
        latest = { self: frame.self, peer: frame.peer };
      },
    });
    return { current: () => latest, stop };
  }

  it("发送者：一条之后输入栏锁住；收件人：收到请求、行在 requests；接受后解锁、行进 primary", async () => {
    const { fake, join } = setup("request");
    const a = join(A);
    const membersA = watchMembers(a.client, fake.conversationId);
    expect(dmRequestStateOf(membersA.current(), a.items().length > 0)).toEqual({
      incoming: false,
      outgoing: true,
      sendLocked: false,
      sharedGroup: false,
    });
    a.send("hi, saw your BTC call");
    expect(dmRequestStateOf(membersA.current(), a.items().length > 0).sendLocked).toBe(true);
    await vi.waitFor(() => expect(fake.messages()).toHaveLength(1));

    const inboxB = createSocialInboxConnector(fake.clientFor(B).inbox, B);
    const release = inboxB.retain();
    fake.deliver();
    const folders = inboxFoldersOf(visibleInboxEntries(inboxB.getSnapshot()));
    expect(folders.primary).toEqual([]);
    expect(folders.requests).toMatchObject([{ preview: "hi, saw your BTC call", unreadCount: 1 }]);
    // 请求不计角标：展示 / 角标用的未读数恒 0
    expect(folders.requests.map(inboxEntryUnreadCount)).toEqual([0]);

    const b = join(B);
    const membersB = watchMembers(b.client, fake.conversationId);
    expect(dmRequestStateOf(membersB.current(), b.items().length > 0)).toMatchObject({
      incoming: true,
    });

    await b.client.conversations.respondToRequest(fake.conversationId, "accept");
    expect(dmRequestStateOf(membersA.current(), a.items().length > 0)).toEqual({
      incoming: false,
      outgoing: false,
      sendLocked: false,
      sharedGroup: false,
    });
    expect(dmRequestStateOf(membersB.current(), b.items().length > 0).incoming).toBe(false);
    fake.deliver();
    expect(inboxFoldersOf(visibleInboxEntries(inboxB.getSnapshot())).primary).toHaveLength(1);
    membersA.stop();
    membersB.stop();
    release();
  });

  it("删除：请求从收件人列表消失；回复即接受", async () => {
    const { fake, join } = setup("request");
    const a = join(A);
    a.send("one");
    await vi.waitFor(() => expect(fake.messages()).toHaveLength(1));
    const inboxB = createSocialInboxConnector(fake.clientFor(B).inbox, B);
    const release = inboxB.retain();
    fake.deliver();
    await fake.clientFor(B).conversations.respondToRequest(fake.conversationId, "delete");
    fake.deliver();
    expect(visibleInboxEntries(inboxB.getSnapshot())).toEqual([]);

    const b = join(B);
    const membersA = watchMembers(a.client, fake.conversationId);
    b.send("actually, hi");
    await vi.waitFor(() =>
      expect(membersA.current()).toEqual({ self: "accepted", peer: "accepted" }),
    );
    membersA.stop();
    release();
  });
});

describe("会话管理：置顶 / 静音 / 清空（SIGLA-2140）", () => {
  it("置顶上限 5、静音时长与清空后新消息重现都走收件箱连接器", async () => {
    const { fake } = setup();
    const inboxB = createSocialInboxConnector(fake.clientFor(B).inbox, B);
    const release = inboxB.retain();

    // 先有两条消息，才有可清空的历史。
    const sender = fake.clientFor(A);
    await sender.conversations.send(fake.conversationId, {
      messageId: ulid(),
      body: "one",
    });
    await sender.conversations.send(fake.conversationId, {
      messageId: ulid(),
      body: "two",
    });
    fake.deliver();
    expect(visibleInboxEntries(inboxB.getSnapshot())[0]).toMatchObject({ preview: "two" });

    await inboxB.pin(fake.conversationId, true);
    expect(inboxB.getSnapshot().entries.get(fake.conversationId)?.pinnedAt).not.toBeNull();
    await inboxB.pin(fake.conversationId, false);
    expect(inboxB.getSnapshot().entries.get(fake.conversationId)?.pinnedAt).toBeNull();

    await inboxB.mute(fake.conversationId, "8h");
    expect(inboxB.getSnapshot().entries.get(fake.conversationId)?.mutedUntil).not.toBeNull();
    await inboxB.mute(fake.conversationId, null);
    expect(inboxB.getSnapshot().entries.get(fake.conversationId)?.mutedUntil).toBeNull();

    await inboxB.clearHistory(fake.conversationId);
    fake.deliver();
    expect(visibleInboxEntries(inboxB.getSnapshot())).toEqual([]);

    await sender.conversations.send(fake.conversationId, { messageId: ulid(), body: "three" });
    fake.deliver();
    expect(visibleInboxEntries(inboxB.getSnapshot())).toMatchObject([{ preview: "three" }]);
    release();
  });

  it("清空记录同时清掉本会话未送达的条目", async () => {
    const { fake, join } = setup();
    const a = join(A);
    a.send("one");
    await vi.waitFor(() => expect(a.items()).toMatchObject([{ body: "one", status: "sent" }]));
    fake.failSends(A, 1, "BLOCKED");
    a.send("blocked probe");
    await vi.waitFor(() =>
      expect(a.items().some((item) => item.status === "undelivered")).toBe(true),
    );

    const inboxA = createSocialInboxConnector(fake.clientFor(A).inbox, A);
    const release = inboxA.retain();
    await inboxA.clearHistory(fake.conversationId);
    expect(a.items()).toEqual([]);
    release();
  });

  it("清空后已打开的线程立即只剩清空之后的消息（不需要用户刷新）", async () => {
    const { fake, join } = setup();
    const a = join(A);
    const b = join(B);
    a.send("one");
    a.send("two");
    await vi.waitFor(() => expect(b.items().map((item) => item.body)).toEqual(["one", "two"]));

    // web 的真实形态：会话列表连接器与已打开的线程同时在线。
    const inboxB = createSocialInboxConnector(fake.clientFor(B).inbox, B);
    const release = inboxB.retain();

    await inboxB.clearHistory(fake.conversationId);
    // 两壳共用的清空动作：收件箱 RPC 成功后让已打开的线程换一代连接，拿按清空游标裁过的 reset。
    expect(b.items()).toEqual([]);
    expect(fake.messages().map((message) => message.body)).toEqual(["one", "two"]);

    // 清空之后的新消息照常到达，且不把旧消息带回来。
    a.send("three");
    await vi.waitFor(() => expect(b.items().map((item) => item.body)).toEqual(["three"]));
    release();
  });
});
