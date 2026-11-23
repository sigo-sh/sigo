// 群频道 → conversation-store 契约（SIG-244，承 ADR-0365 §3 / ADR-0281 §8）：握手增量、加载旧消息、markRead、
// 断线重发同 id、拒收进 rejected、图片拒收、离线冷启动读副本。跑在内存假分片上（真协议帧 + 真同步判定）。
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  bindConversationReplica,
  conversationStoreFor,
  loadOlderConversation,
  markConversationRead,
  resetConversationStoresForTest,
  type ConversationReplica,
  type ConversationReplicaPort,
} from "@sigla/conversation-store";

import { groupChatMessagesOf } from "../../application/group/chat/groupChatView";
import {
  discardGroupOutgoing,
  rejectGroupImage,
  retryGroupOutgoing,
  sendGroupMessage,
  type GroupStore,
} from "../../application/group/send/groupOutgoing";
import {
  GroupRpcFailure,
  type GroupHttpPort,
  type GroupSocketHandlers,
  type SocialGroupClient,
} from "../../application/ports/groupTransport";
import {
  GROUP_BATCH_FRAME,
  GROUP_HELLO_FRAME,
  GROUP_ONLINE_FRAME,
  GROUP_RPC_RESULT_FRAME,
  GROUP_VISITOR_POLL_INTERVAL_MS,
  type GroupMessageView,
} from "../../domain/value-objects/groupProtocol";
import { createGroupChannelConnector, GROUP_RECONNECT_JITTER_MS } from "./GroupChannelConnector";
import { startGroupConversation } from "./groupConversationSync";

const GROUP = "grp_01KS1G1A0000000000000000AA";
const CHANNEL = "ch_01KS1G1A0000000000000000AB";
const OTHER = "ch_01KS1G1A0000000000000000AC";
const OWNER = "me";

afterEach(() => resetConversationStoresForTest());

function message(
  seq: number,
  id = `01KS1G1A${String(seq).padStart(18, "0")}`,
  channelId = CHANNEL,
): GroupMessageView {
  return {
    id,
    channelId,
    seq,
    senderId: "peer",
    kind: "text",
    body: `m${seq}`,
    createdAt: "2026-11-11T00:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    replyTo: null,
    reactions: [],
    mentions: [],
    attachments: [],
    card: null,
    cardKind: null,
  };
}

/** 内存副本端口：与壳的加密端口同形状（只做展示，不参与判定）。 */
function memoryReplica<M>(): ConversationReplicaPort<M> {
  const records = new Map<string, ConversationReplica<M>>();
  const keyOf = (owner: string, conversation: string) => `${owner}\n${conversation}`;
  return {
    read: async (owner, conversation) => records.get(keyOf(owner, conversation)) ?? null,
    write: async (owner, conversation, replica) => {
      records.set(keyOf(owner, conversation), replica);
    },
    remove: async (owner, conversation) => {
      records.delete(keyOf(owner, conversation));
    },
    clear: async () => {
      records.clear();
    },
  };
}

/** 服务端替身：每条连接一组 handlers，历史按 seq 切页。 */
function fakeServer(initial: GroupMessageView[] = []) {
  const stored = [...initial];
  const historyCalls: string[] = [];
  const sockets: {
    handlers: GroupSocketHandlers;
    sent: Record<string, unknown>[];
    open: boolean;
  }[] = [];
  let tickets = 0;
  const http: GroupHttpPort = {
    create: vi.fn(),
    view: vi.fn(),
    join: vi.fn(),
    leave: vi.fn(),
    heads: vi.fn(),
    marketGroup: vi.fn(),
    joinMarketGroup: vi.fn(),
    marketGroups: vi.fn(),
    searchGroups: vi.fn(),
    groupDirectory: vi.fn(),
    moderateMessage: vi.fn(),
    moderateMember: vi.fn(),
    setSlowMode: vi.fn(),
    reportMessage: vi.fn(),
    reportUser: vi.fn(),
    reportGroup: vi.fn(),
    reports: vi.fn(),
    resolveReport: vi.fn(),
    appeals: vi.fn(),
    submitAppeal: vi.fn(),
    groupAppeals: vi.fn(),
    decideGroupAppeal: vi.fn(),
    connect: vi.fn(async () => ({
      ticket: `t${++tickets}`,
      shard: 0,
      expiresAt: "2026-11-11T00:01:00.000Z",
      mode: "live" as const,
    })),
    history: vi.fn(
      async (_group: string, channel: string, before: number | null, limit: number) => {
        historyCalls.push(channel);
        const older = stored.filter(
          (m) => m.channelId === channel && (before === null || m.seq < before),
        );
        const page = older.slice(-limit);
        return { messages: page, hasOlder: older.length > page.length };
      },
    ),
    pins: vi.fn(async () => ({ pins: [] })),
    speakers: vi.fn(async () => ({ speakers: [] })),
    createInviteLink: vi.fn(),
    inviteLinks: vi.fn(async () => []),
    revokeInviteLink: vi.fn(),
    invitePreview: vi.fn(),
    joinByInvite: vi.fn(),
    joinRequests: vi.fn(async () => []),
    decideJoinRequest: vi.fn(),
    inviteMember: vi.fn(),
    respondInvitation: vi.fn(),
    setApprovalRequired: vi.fn(),
    members: vi.fn(),
    createChannel: vi.fn(),
    updateChannel: vi.fn(),
    deleteChannel: vi.fn(),
    renameGroup: vi.fn(),
    setMemberRole: vi.fn(),
    transferOwner: vi.fn(),
    dissolveGroup: vi.fn(),
    moderationSettings: vi.fn(),
    setRaidMode: vi.fn(),
    appendLinkHost: vi.fn(),
    replaceBlockedTerms: vi.fn(),
    systemNotifications: vi.fn(),
    markSystemNotificationsRead: vi.fn(),
    invitationPrecheck: vi.fn(),
    updateGroupProfile: vi.fn(),
    removeGroupIcon: vi.fn(),
    bans: vi.fn(),
    removeLinkHost: vi.fn(),
  };
  const client: SocialGroupClient = {
    http,
    media: { upload: vi.fn(), source: vi.fn(), uploadIcon: vi.fn() },
    socket: {
      open: (_groupId, _ticket, handlers) => {
        const entry = { handlers, sent: [] as Record<string, unknown>[], open: true };
        sockets.push(entry);
        return {
          send: (data) => {
            if (!entry.open) return false;
            entry.sent.push(JSON.parse(data) as Record<string, unknown>);
            return true;
          },
          close: () => {
            entry.open = false;
          },
        };
      },
    },
  };
  const latest = () => sockets.at(-1)!;
  return {
    client,
    http,
    stored,
    sockets,
    latest,
    historyCalls,
    /** 本连接发出的某类 RPC。 */
    sent(method: "send" | "watch" | "edit") {
      return latest().sent.filter((frame) => frame["method"] === method);
    },
    hello(lastSeq: number, otherSeq = 0) {
      latest().handlers.onFrame({
        type: GROUP_HELLO_FRAME,
        groupId: GROUP,
        role: "member",
        heads: [
          { channelId: CHANNEL, lastSeq },
          { channelId: OTHER, lastSeq: otherSeq },
        ],
        online: 2,
      });
    },
    /** 正在看的频道：全文 + head。 */
    push(messages: GroupMessageView[]) {
      stored.push(...messages);
      latest().handlers.onFrame({
        type: GROUP_BATCH_FRAME,
        messages,
        heads: [{ channelId: messages.at(-1)!.channelId, lastSeq: messages.at(-1)!.seq }],
      });
    },
    /** 没在看的频道：服务端只给 head。 */
    pushHeadOnly(messages: GroupMessageView[]) {
      stored.push(...messages);
      latest().handlers.onFrame({
        type: GROUP_BATCH_FRAME,
        messages: [],
        heads: [{ channelId: messages.at(-1)!.channelId, lastSeq: messages.at(-1)!.seq }],
      });
    },
    drop(code = 1006) {
      latest().open = false;
      latest().handlers.onClose(code);
    },
    /** 服务端确认最后一条 send（回显同 id 的消息，seq 续在频道末尾）。 */
    ack() {
      const request = latest()
        .sent.filter((frame) => frame["method"] === "send")
        .at(-1)!;
      const params = request["params"] as {
        clientMessageId: string;
        channelId: string;
        body: string;
      };
      const seq = (stored.filter((m) => m.channelId === params.channelId).at(-1)?.seq ?? 0) + 1;
      const confirmed: GroupMessageView = {
        ...message(seq, params.clientMessageId, params.channelId),
        body: params.body,
        senderId: OWNER,
      };
      stored.push(confirmed);
      latest().handlers.onFrame({
        type: GROUP_RPC_RESULT_FRAME,
        id: String(request["id"]),
        ok: true,
        result: { message: confirmed },
      });
    },
  };
}

function storeFor(channelId: string = CHANNEL): GroupStore {
  return conversationStoreFor<GroupMessageView, number>(OWNER, {
    source: "group",
    id: channelId,
  });
}

function setup(initial: GroupMessageView[] = [], options: { mode?: "live" | "poll" } = {}) {
  const server = fakeServer(initial);
  if (options.mode === "poll")
    vi.mocked(server.http.connect).mockResolvedValue({
      ticket: "",
      shard: 0,
      expiresAt: "2026-11-11T00:01:00.000Z",
      mode: "poll",
    });
  const timers: { fn: () => void; ms: number }[] = [];
  const markRead = vi.fn();
  let ulid = 0;
  const connector = createGroupChannelConnector({
    client: server.client,
    groupId: GROUP,
    markRead,
    random: () => 0.5,
    setTimer: (fn, ms) => {
      const timer = { fn, ms };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      const index = timers.indexOf(handle as (typeof timers)[number]);
      if (index >= 0) timers.splice(index, 1);
    },
  });
  const store = storeFor(CHANNEL);
  const stop = startGroupConversation(store, connector, CHANNEL);
  connector.start();
  const messages = (target = store) => target.getState().conversation.messages.map((m) => m.seq);
  const items = () =>
    groupChatMessagesOf(store.getState(), { selfId: OWNER, groupId: GROUP, rules: null });
  const send = (
    text: string,
    options: {
      replyToSeq?: number | null;
      entities?: Parameters<typeof sendGroupMessage>[3]["entities"];
      attachments?: Parameters<typeof sendGroupMessage>[3]["attachments"];
      card?: Parameters<typeof sendGroupMessage>[3]["card"];
    } = {},
  ) =>
    sendGroupMessage(store, connector, CHANNEL, {
      messageId: `01KS1G1ACLIENT${String(++ulid).padStart(12, "0")}`,
      text,
      queuedAt: Date.now(),
      ...(options.replyToSeq === undefined ? {} : { replyToSeq: options.replyToSeq }),
      ...(options.entities === undefined ? {} : { entities: options.entities }),
      ...(options.attachments === undefined ? {} : { attachments: options.attachments }),
      ...(options.card === undefined ? {} : { card: options.card }),
    });
  return { server, connector, timers, store, stop, messages, items, send, markRead };
}

describe("GroupChannelConnector 的会话 store 契约", () => {
  it("领票连上后 hello 只给 head；按 head 补拉最新一页，之后收实时批次", async () => {
    const { server, connector, messages } = setup([message(1), message(2)]);
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(2);
    await vi.waitFor(() => expect(messages()).toEqual([1, 2]));
    expect(connector.snapshot()).toMatchObject({ status: "live", role: "member" });
    // 首帧是 sync：store 进入 synced（不再是 syncing / hydrating）。
    await vi.waitFor(() => expect(storeFor().getState().conversation.syncState).toBe("synced"));
    server.push([message(3)]);
    expect(messages()).toEqual([1, 2, 3]);
  });

  it("断线（1013 / 1006）按 0–10 秒抖动重连并重新领票；重连后补拉缺口", async () => {
    const { server, connector, timers, messages } = setup([message(1)]);
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(1);
    await vi.waitFor(() => expect(messages()).toEqual([1]));

    server.drop(1013);
    expect(connector.snapshot().status).toBe("offline");
    const reconnect = timers.find((timer) => timer.ms === GROUP_RECONNECT_JITTER_MS * 0.5);
    expect(reconnect).toBeDefined();
    server.stored.push(message(2), message(3));
    reconnect!.fn();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(2));
    expect(server.http.connect).toHaveBeenCalledTimes(2);
    expect(server.latest().sent).toEqual([]);
    server.hello(3);
    await vi.waitFor(() => expect(messages()).toEqual([1, 2, 3]));
    // 新连接上重新声明正在看的频道。
    expect(server.sent("watch")).toMatchObject([{ params: { channelId: CHANNEL } }]);
  });

  it("实时批次出现序号缺口时 HTTP 补拉", async () => {
    const { server, messages } = setup([message(1)]);
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(1);
    await vi.waitFor(() => expect(messages()).toEqual([1]));
    server.stored.push(message(2));
    server.push([message(3)]);
    await vi.waitFor(() => expect(messages()).toEqual([1, 2, 3]));
  });

  it("发送带 clientMessageId；断线没确认的消息重连后用同一个 id 重发", async () => {
    const { server, connector, timers, store, messages, send } = setup();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(0);
    await vi.waitFor(() => expect(connector.snapshot().status).toBe("live"));
    await vi.waitFor(() => expect(store.getState().connected).toBe(true));

    const sent = send("  hello  ");
    expect(sent).toBe(true);
    const id = store.getState().conversation.outbox[0]!.messageId;
    const first = server.sent("send")[0]!;
    expect(first).toMatchObject({
      method: "send",
      params: { clientMessageId: id, channelId: CHANNEL, body: "hello" },
    });
    server.drop();
    await vi.waitFor(() =>
      expect(store.getState().conversation.outbox).toMatchObject([
        { messageId: id, status: "failed" },
      ]),
    );

    timers.at(-1)!.fn();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(2));
    server.hello(0);
    await vi.waitFor(() => expect(server.sent("send")).toHaveLength(1));
    const resent = server.sent("send")[0]!;
    expect(resent["params"]).toEqual(first["params"]);
    server.latest().handlers.onFrame({
      type: GROUP_RPC_RESULT_FRAME,
      id: String(resent["id"]),
      ok: true,
      result: { message: { ...message(1, id!), body: "hello", senderId: OWNER } },
    });
    await vi.waitFor(() => expect(store.getState().conversation.outbox).toEqual([]));
    expect(messages()).toEqual([1]);
  });

  it("输入框的 mention entity 随 send 发出（SIG-249）", async () => {
    const { server, connector, store, send } = setup();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(0);
    await vi.waitFor(() => expect(connector.snapshot().status).toBe("live"));

    send("hi @bob", {
      entities: [{ kind: "mention", start: 3, end: 7, target: { kind: "user", id: "u-bob" } }],
    });
    expect(server.sent("send")[0]).toMatchObject({
      params: {
        body: "hi @bob",
        mentions: [{ kind: "user", start: 3, end: 7, userId: "u-bob" }],
      },
    });
    server.ack();
    // 没有提及就不带字段。
    send("plain");
    await vi.waitFor(() => expect(server.sent("send")).toHaveLength(2));
    expect(server.sent("send")[1]?.["params"]).not.toHaveProperty("mentions");
  });

  it("输入框的 cashtag entity 随 send 发出（SIG-251）", async () => {
    const { server, connector, send } = setup();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(0);
    await vi.waitFor(() => expect(connector.snapshot().status).toBe("live"));

    send("hi $BTC", {
      entities: [{ kind: "cashtag", start: 3, end: 7, symbol: "BTC" }],
    });
    expect(server.sent("send")[0]).toMatchObject({
      params: {
        body: "hi $BTC",
        cashtags: [{ kind: "cashtag", start: 3, end: 7, symbol: "BTC" }],
      },
    });
    server.ack();
    // 没有币种标签就不带字段。
    send("plain");
    await vi.waitFor(() => expect(server.sent("send")).toHaveLength(2));
    expect(server.sent("send")[1]?.["params"]).not.toHaveProperty("cashtags");
  });

  it("编辑带 trim 后的正文与平移后的 mention / cashtag（SIG-255）", async () => {
    const { server, connector } = setup();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(0);
    await vi.waitFor(() => expect(connector.snapshot().status).toBe("live"));

    const edited = connector.edit(CHANNEL, 7, {
      text: "  hi @bob $BTC  ",
      entities: [
        { kind: "mention", start: 5, end: 9, target: { kind: "user", id: "u-bob" } },
        { kind: "cashtag", start: 10, end: 14, symbol: "BTC" },
      ],
    });
    expect(server.sent("edit")[0]).toMatchObject({
      params: {
        channelId: CHANNEL,
        seq: 7,
        body: "hi @bob $BTC",
        mentions: [{ kind: "user", start: 3, end: 7, userId: "u-bob" }],
        cashtags: [{ kind: "cashtag", start: 8, end: 12, symbol: "BTC" }],
      },
    });
    const request = server.sent("edit")[0]!;
    server.latest().handlers.onFrame({
      type: GROUP_RPC_RESULT_FRAME,
      id: String(request["id"]),
      ok: true,
      result: { message: { ...message(7), body: "hi @bob $BTC", senderId: OWNER } },
    });
    await expect(edited).resolves.toBeNull();
  });

  it("图片票据随 send 发出；纯图片消息正文为空、不算提及（SIGLA-2294）", async () => {
    const { server, connector, send } = setup();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(0);
    await vi.waitFor(() => expect(connector.snapshot().status).toBe("live"));
    const image = {
      token: "t-1",
      mime: "image/webp" as const,
      width: 10,
      height: 20,
      localUri: "blob:local",
    };
    expect(send("   ", { attachments: [image] })).toBe(true);
    expect(server.sent("send")[0]).toMatchObject({
      params: { body: "", attachments: [{ token: "t-1" }] },
    });
    // 只把 token 发给服务端（localUri 只给本机预览）。
    expect(JSON.stringify(server.sent("send")[0])).not.toContain("blob:local");
    server.ack();
    // 带说明文字照常；没图的消息不带字段。
    send(" chart ", { attachments: [image] });
    await vi.waitFor(() => expect(server.sent("send")).toHaveLength(2));
    expect(server.sent("send")[1]).toMatchObject({ params: { body: "chart" } });
    server.ack();
    send("plain");
    await vi.waitFor(() => expect(server.sent("send")).toHaveLength(3));
    expect(server.sent("send")[2]?.["params"]).not.toHaveProperty("attachments");
  });

  it("服务端拒收（NOT_MEMBER）落 rejected：重连不补发、手动重试无效", async () => {
    const { server, connector, timers, store, send } = setup();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(0);
    await vi.waitFor(() => expect(connector.snapshot().status).toBe("live"));
    expect(send("   ")).toBe(false);
    send("hi");
    const request = server.sent("send")[0]!;
    server.latest().handlers.onFrame({
      type: GROUP_RPC_RESULT_FRAME,
      id: String(request["id"]),
      ok: false,
      error: "NOT_MEMBER",
    });
    await vi.waitFor(() =>
      expect(store.getState().conversation.outbox).toMatchObject([{ status: "rejected" }]),
    );
    const [entry] = store.getState().conversation.outbox;
    expect(JSON.parse(entry!.error ?? "{}")).toMatchObject({ code: "NOT_MEMBER" });
    retryGroupOutgoing(store, connector, CHANNEL, entry!.messageId);
    expect(store.getState().conversation.outbox[0]?.status).toBe("rejected");
    // 重连不补发。
    server.drop();
    timers.at(-1)!.fn();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(2));
    server.hello(0);
    await Promise.resolve();
    expect(server.sent("send")).toHaveLength(0);
    expect(new GroupRpcFailure("NOT_MEMBER").code).toBe("NOT_MEMBER");
  });

  it("限速拒绝落 failed 并记下可重试时刻；倒计时后 Retry 用同一个 id 重发", async () => {
    const { server, connector, store, send } = setup();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(0);
    await vi.waitFor(() => expect(connector.snapshot().status).toBe("live"));
    send("and the 4h is curling up too");
    const before = Date.now();
    server.latest().handlers.onFrame({
      type: GROUP_RPC_RESULT_FRAME,
      id: String(server.sent("send")[0]!["id"]),
      ok: false,
      error: "RATE_LIMITED",
      retryAfterSeconds: 9,
    });
    await vi.waitFor(() =>
      expect(store.getState().conversation.outbox).toMatchObject([{ status: "failed" }]),
    );
    const [entry] = store.getState().conversation.outbox;
    const failure = JSON.parse(entry!.error ?? "{}") as { code: string; retryAt: string };
    expect(failure.code).toBe("RATE_LIMITED");
    const retryAt = Date.parse(failure.retryAt);
    expect(retryAt - before).toBeGreaterThanOrEqual(9_000);
    expect(retryAt - before).toBeLessThan(10_000);

    retryGroupOutgoing(store, connector, CHANNEL, entry!.messageId);
    expect(server.sent("send")).toHaveLength(2);
    expect(server.sent("send")[1]?.["params"]).toMatchObject({ clientMessageId: entry!.messageId });
  });

  it("图片被拒收（IMAGE_REJECTED）落本地失败行：不发送、不能重试、能删", async () => {
    const { server, store, connector, items, messages } = setup();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(0);
    const preview = {
      token: "",
      mime: "image/png" as const,
      width: 10,
      height: 10,
      localUri: "blob:x",
    };
    rejectGroupImage(store, {
      messageId: "img-1",
      attachments: [preview],
      queuedAt: Date.now(),
    });
    const [row] = store.getState().conversation.outbox;
    expect(row).toMatchObject({ messageId: "img-1", status: "rejected" });
    expect(items()).toMatchObject([
      { id: "img-1", status: "rejected", sendRejection: { code: "IMAGE_REJECTED" } },
    ]);
    retryGroupOutgoing(store, connector, CHANNEL, "img-1");
    expect(store.getState().conversation.outbox[0]?.status).toBe("rejected");
    expect(server.sent("send")).toHaveLength(0);
    discardGroupOutgoing(store, "img-1");
    expect(store.getState().conversation.outbox).toEqual([]);
    expect(messages()).toEqual([]);
  });

  it("加载更早：按最早 seq 往前翻一页", async () => {
    const stored = Array.from({ length: 60 }, (_, index) => message(index + 1));
    const { server, store, messages } = setup(stored);
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(60);
    await vi.waitFor(() => expect(messages()).toHaveLength(50));
    expect(store.getState().conversation.hasOlder).toBe(true);
    await loadOlderConversation(store);
    expect(messages()).toHaveLength(60);
    expect(store.getState().conversation.hasOlder).toBe(false);
  });

  it("hello 后声明正在看的频道；只补拉正在看的频道，其它频道只记 head", async () => {
    const { server, connector, messages } = setup([message(1), message(1, "x1", OTHER)]);
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(1, 1);
    await vi.waitFor(() => expect(messages()).toEqual([1]));
    expect(server.sent("watch")).toMatchObject([{ params: { channelId: CHANNEL } }]);
    expect(server.historyCalls).toEqual([CHANNEL]);
    expect(connector.snapshot().heads.get(OTHER)).toBe(1);

    server.pushHeadOnly([message(2, "x2", OTHER)]);
    expect(connector.snapshot().heads.get(OTHER)).toBe(2);
    expect(messages()).toEqual([1]);
    expect(server.historyCalls).toEqual([CHANNEL]);
  });

  it("切换正在看的频道：发 watch，新频道补拉到自己的 store", async () => {
    const { server, connector, store, stop } = setup([
      message(1),
      message(1, "x1", OTHER),
      message(2, "x2", OTHER),
    ]);
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(1, 2);
    await vi.waitFor(() => expect(store.getState().conversation.messages).toHaveLength(1));

    // 切到另一个频道：前端换 store（同一注册表、不同键）。
    stop();
    connector.watch(OTHER);
    const otherStore = storeFor(OTHER);
    const stopOther = startGroupConversation(otherStore, connector, OTHER);
    expect(server.sent("watch").at(-1)).toMatchObject({ params: { channelId: OTHER } });
    await vi.waitFor(() =>
      expect(otherStore.getState().conversation.messages.map((m) => m.seq)).toEqual([1, 2]),
    );
    server.push([message(3, "x3", OTHER)]);
    expect(otherStore.getState().conversation.messages.map((m) => m.seq)).toEqual([1, 2, 3]);
    stopOther();
  });

  it("正在看的频道 head 超过本地（watch 生效前只收到 head）时补拉", async () => {
    const { server, messages } = setup([message(1)]);
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(1);
    await vi.waitFor(() => expect(messages()).toEqual([1]));
    server.pushHeadOnly([message(2)]);
    await vi.waitFor(() => expect(messages()).toEqual([1, 2]));
  });

  it("访客降级为轮询：不连 WS，每 5 秒拉一次最新一页（SIGLA-2297）", async () => {
    const { server, connector, timers, messages } = setup([message(1), message(2)], {
      mode: "poll",
    });
    await vi.waitFor(() => expect(connector.snapshot().status).toBe("polling"));
    expect(server.sockets).toHaveLength(0);
    await vi.waitFor(() => expect(messages()).toEqual([1, 2]));

    const poll = timers.find((timer) => timer.ms === GROUP_VISITOR_POLL_INTERVAL_MS);
    expect(poll).toBeDefined();
    server.stored.push(message(3));
    poll!.fn();
    await vi.waitFor(() => expect(messages()).toEqual([1, 2, 3]));
    // 每次拉完继续挂下一个 5 秒节拍。
    expect(
      timers.some((timer) => timer !== poll && timer.ms === GROUP_VISITOR_POLL_INTERVAL_MS),
    ).toBe(true);
    connector.stop();
  });

  it("在线数：hello 给初值，之后按在线帧更新", async () => {
    const { server, connector } = setup();
    expect(connector.snapshot().online).toBeNull();
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(0);
    expect(connector.snapshot().online).toBe(2);
    server.latest().handlers.onFrame({ type: GROUP_ONLINE_FRAME, online: 1234 });
    expect(connector.snapshot().online).toBe(1234);
  });

  it("watch 生效前连续多帧只带 head：补拉不并发，途中前进的 head 合并成一次追补", async () => {
    const { server, messages } = setup([message(1)]);
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(1);
    await vi.waitFor(() => expect(messages()).toEqual([1]));
    const before = server.historyCalls.length;
    server.pushHeadOnly([message(2)]);
    server.pushHeadOnly([message(3)]);
    server.pushHeadOnly([message(4)]);
    await vi.waitFor(() => expect(messages()).toEqual([1, 2, 3, 4]));
    // 首次补拉 + 一次合并追补（三帧不各起一次）。
    expect(server.historyCalls.length - before).toBe(2);
  });

  it("markRead：阅读推进到末条时按频道 seq 上报（ADR-0281 §3）", async () => {
    const { server, connector, store, markRead } = setup([message(1), message(2)]);
    await vi.waitFor(() => expect(server.sockets).toHaveLength(1));
    server.hello(2);
    await vi.waitFor(() => expect(store.getState().conversation.messages).toHaveLength(2));
    await markConversationRead(store, store.getState().conversation.messages.at(-1)!.id);
    expect(markRead).toHaveBeenCalledWith(CHANNEL, 2);
    expect(connector.snapshot().status).toBe("live");
  });

  it("离线冷启动：副本读完就画出频道内容，不等分片（ADR-0365 §3）", async () => {
    const port = memoryReplica<GroupMessageView>();
    // 上一次运行写下的副本（最近 50 条）。
    await port.write(OWNER, `group:${CHANNEL}`, {
      version: 2,
      messages: [message(1), message(2)],
      hasOlder: false,
      readingAnchor: null,
      outbox: [],
    });
    bindConversationReplica("group", port);

    const server = fakeServer([message(1), message(2), message(3)]);
    const connector = createGroupChannelConnector({
      client: server.client,
      groupId: GROUP,
      markRead: vi.fn(),
      random: () => 0.5,
      setTimer: () => 0,
      clearTimer: () => undefined,
    });
    const store = storeFor(CHANNEL);
    const stop = startGroupConversation(store, connector, CHANNEL);
    // 还没 start()：连都没连，store 先读副本。
    await vi.waitFor(() =>
      expect(store.getState().conversation.messages.map((m) => m.seq)).toEqual([1, 2]),
    );
    expect(store.getState().conversation.syncState).toBe("syncing");
    expect(connector.snapshot().status).toBe("connecting");
    stop();
  });
});
