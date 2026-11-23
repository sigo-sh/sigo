// 私信 → 统一消息视图的契约（ADR-0365 §2，SIG-243）：跑在 `/testing` 门的内存假私信上（真 schema + 真同步 + 假传输），
// 断言投影出的 `ChatMessageView` 与 `actionsOf`：外链 entity（请求态不出）、引用、编辑、撤回、未送达、请求锁定、只读。
import { afterEach, describe, expect, it, vi } from "vitest";

import { conversationStoreFor, resetConversationStoresForTest } from "@sigla/conversation-store";

import {
  directChatActionsOf,
  directChatMessagesOf,
  directChatUnreadRuleFor,
  type DirectChatActionContext,
} from "../../application/dm/directChatView";
import { sendDirectText, type DmStore } from "../../application/dm/dmOutgoing";
import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import { createFakeDirectConversation } from "../../testing/fakeDirectConversation";
import { channelConversationKey } from "./DirectConversationConnector";
import { startDirectConversation } from "./directConversationSync";

const A = "user-a";
const B = "user-b";
const MINUTE = 60_000;
let ids = 0;
const ulid = () => `01KS1G1A2243${String(++ids).padStart(14, "0")}`;

afterEach(() => resetConversationStoresForTest());

function setup(mode: "direct" | "request" = "direct") {
  const fake = createFakeDirectConversation({ a: A, b: B, mode });
  const join = (userId: string) => {
    const client = fake.clientFor(userId);
    const store: DmStore = conversationStoreFor<ChannelMessageView, number>(
      userId,
      channelConversationKey("dm", fake.conversationId),
    );
    startDirectConversation(store, client.conversations, fake.conversationId);
    const send = (text: string, replyToSeq: number | null = null) =>
      sendDirectText(store, client.conversations, fake.conversationId, {
        messageId: ulid(),
        text,
        replyToSeq,
        queuedAt: Date.now(),
      });
    const view = (linksEnabled = true) =>
      directChatMessagesOf(store.getState(), {
        selfId: userId,
        linksEnabled,
      });
    return { client, store, send, view };
  };
  return { fake, join };
}

const directOf = (overrides: Partial<DirectChatActionContext> = {}): DirectChatActionContext => ({
  selfId: A,
  nowMs: 0,
  readOnly: false,
  sendLocked: false,
  ...overrides,
});

describe("私信投影", () => {
  it("已送达的文字：作者 / 状态 / 正文；外链按区间成 link entity，请求态保持纯文字", async () => {
    const { join } = setup();
    const a = join(A);
    a.send("see https://hyperliquid.xyz/trade.");
    await vi.waitFor(() => expect(a.view()).toMatchObject([{ status: "sent" }]));
    const [message] = a.view();
    expect(message).toMatchObject({
      author: { kind: "human", id: A },
      seq: 1,
      replyTo: null,
      edited: false,
      removed: null,
      underReview: null,
      statusReason: null,
    });
    expect(message?.content).toEqual([
      {
        type: "text",
        text: [
          {
            kind: "paragraph",
            inlines: [
              { kind: "text", text: "see " },
              {
                kind: "entity",
                text: "https://hyperliquid.xyz/trade",
                entity: { kind: "link", start: 4, end: 33, href: "https://hyperliquid.xyz/trade" },
              },
              { kind: "text", text: "." },
            ],
          },
        ],
      },
    ]);
    expect(a.view(false)[0]?.content).toEqual([
      {
        type: "text",
        text: [
          {
            kind: "paragraph",
            inlines: [{ kind: "text", text: "see https://hyperliquid.xyz/trade." }],
          },
        ],
      },
    ]);
  });

  it("wire entity：mention / cashtag 原样成 RichText，self 由观看者补；请求态去掉外链", async () => {
    const { fake, join } = setup();
    const a = join(A);
    sendDirectText(a.store, a.client.conversations, fake.conversationId, {
      messageId: ulid(),
      text: "@user-b $BTC https://x.io/a",
      entities: [
        { kind: "mention", start: 0, end: 7, target: { kind: "user", id: B } },
        { kind: "cashtag", start: 8, end: 12, symbol: "BTC" },
      ],
      queuedAt: Date.now(),
    });
    await vi.waitFor(() => expect(a.view()).toMatchObject([{ status: "sent" }]));
    const [message] = a.view();
    const inlines = message?.content[0]?.type === "text" ? message.content[0].text[0] : undefined;
    expect(inlines).toMatchObject({
      kind: "paragraph",
      inlines: [
        { kind: "entity", text: "@user-b", entity: { kind: "mention", self: false } },
        { kind: "text", text: " " },
        { kind: "entity", text: "$BTC", entity: { kind: "cashtag", symbol: "BTC" } },
        { kind: "text", text: " " },
        { kind: "entity", text: "https://x.io/a", entity: { kind: "link" } },
      ],
    });
    // 请求态：链接不可点，mention / cashtag 照常
    const plain = a.view(false);
    expect(JSON.stringify(plain)).not.toContain('"kind":"link"');
  });

  it("发送中 → sending、无操作；回显后 → sent", async () => {
    const { fake, join } = setup();
    const a = join(A);
    fake.setOnline(A, false);
    a.send("gm");
    const [pending] = a.view();
    expect(pending).toMatchObject({ status: "sending", seq: null });
    expect(directChatActionsOf(pending!, directOf())).toEqual([]);
    fake.setOnline(A, true);
    await vi.waitFor(() => expect(a.view()).toMatchObject([{ status: "sent" }]));
  });

  it("引用回复：replyTo 的 seq 换成本地 id，摘录为原文", async () => {
    const { join } = setup();
    const a = join(A);
    const b = join(B);
    a.send("long BTC?");
    await vi.waitFor(() => expect(b.view()).toHaveLength(1));
    b.send("yes", 1);
    await vi.waitFor(() => expect(a.view()).toHaveLength(2));
    const [target, reply] = a.view();
    expect(reply?.replyTo).toEqual({
      id: target?.id,
      authorId: A,
      excerpt: "long BTC?",
      removed: false,
    });
  });

  it("编辑：edited 置位、正文换新；对端同步看到", async () => {
    const { fake, join } = setup();
    const a = join(A);
    const b = join(B);
    a.send("gm");
    await vi.waitFor(() => expect(b.view()).toHaveLength(1));
    await a.client.conversations.edit(fake.conversationId, { seq: 1, body: "gm gm" });
    await vi.waitFor(() => expect(b.view()[0]?.edited).toBe(true));
    expect(b.view()[0]?.content).toEqual([
      { type: "text", text: [{ kind: "paragraph", inlines: [{ kind: "text", text: "gm gm" }] }] },
    ]);
  });

  it("撤回：removed = author，内容与表情清空，没有任何操作；引用它的消息摘录变占位", async () => {
    const { fake, join } = setup();
    const a = join(A);
    const b = join(B);
    a.send("oops");
    await vi.waitFor(() => expect(b.view()).toHaveLength(1));
    await b.client.conversations.react(fake.conversationId, { seq: 1, emoji: "👍", active: true });
    b.send("what?", 1);
    await vi.waitFor(() => expect(a.view()).toHaveLength(2));
    await a.client.conversations.unsend(fake.conversationId, { seq: 1 });
    await vi.waitFor(() => expect(b.view()[0]?.removed).toBe("author"));
    const [removed, reply] = b.view();
    expect(removed).toMatchObject({ content: [], reactions: [] });
    expect(directChatActionsOf(removed!, directOf({ selfId: B }))).toEqual([]);
    expect(reply?.replyTo).toMatchObject({ excerpt: null, removed: true });
  });

  it("表情：count / mine 按观看者算", async () => {
    const { fake, join } = setup();
    const a = join(A);
    const b = join(B);
    a.send("gm");
    await vi.waitFor(() => expect(b.view()).toHaveLength(1));
    await b.client.conversations.react(fake.conversationId, { seq: 1, emoji: "🔥", active: true });
    await vi.waitFor(() => expect(a.view()[0]?.reactions).toHaveLength(1));
    expect(a.view()[0]?.reactions).toEqual([{ emoji: "🔥", count: 1, mine: false }]);
    expect(b.view()[0]?.reactions).toEqual([{ emoji: "🔥", count: 1, mine: true }]);
  });

  it("未读规则：只算对方发的、seq 大于分界的", async () => {
    const { join } = setup();
    const a = join(A);
    const b = join(B);
    a.send("one");
    a.send("two");
    await vi.waitFor(() => expect(b.view()).toHaveLength(2));
    const rule = directChatUnreadRuleFor(B);
    const [one, two] = b.view();
    expect(rule.isInbound(one!)).toBe(true);
    expect(rule.isUnread(one!, 1)).toBe(false);
    expect(rule.isUnread(two!, 1)).toBe(true);
    expect(directChatUnreadRuleFor(A).isInbound(one!)).toBe(false);
  });
});

describe("私信 actionsOf", () => {
  async function sentPair() {
    const { join } = setup();
    const a = join(A);
    a.send("gm");
    await vi.waitFor(() => expect(a.view()).toMatchObject([{ status: "sent" }]));
    const message = a.view()[0]!;
    return { message, createdMs: Date.parse(message.createdAt) };
  }

  it("自己的 15 分钟内：表情 / 回复 / 编辑 / 撤回 / 举报；过时限编辑与撤回收起", async () => {
    const { message, createdMs } = await sentPair();
    expect(directChatActionsOf(message, directOf({ nowMs: createdMs + MINUTE }))).toEqual([
      "react",
      "reply",
      "edit",
      "remove",
      "report",
    ]);
    expect(directChatActionsOf(message, directOf({ nowMs: createdMs + 16 * MINUTE }))).toEqual([
      "react",
      "reply",
      "report",
    ]);
  });

  it("别人的：没有编辑 / 撤回", async () => {
    const { message, createdMs } = await sentPair();
    expect(directChatActionsOf(message, directOf({ selfId: B, nowMs: createdMs }))).toEqual([
      "react",
      "reply",
      "report",
    ]);
  });

  it("请求锁定（发出的请求已用掉那一条）：回复收起", async () => {
    const { message, createdMs } = await sentPair();
    expect(directChatActionsOf(message, directOf({ nowMs: createdMs, sendLocked: true }))).toEqual([
      "react",
      "edit",
      "remove",
      "report",
    ]);
  });

  it("对方已注销（只读）：只剩撤回与举报", async () => {
    const { message, createdMs } = await sentPair();
    expect(directChatActionsOf(message, directOf({ nowMs: createdMs, readOnly: true }))).toEqual([
      "remove",
      "report",
    ]);
  });

  it("请求态的消息请求：发出方锁定后 view 不出链接、actions 不给回复", async () => {
    const { join } = setup("request");
    const a = join(A);
    a.send("hi https://x.io");
    await vi.waitFor(() => expect(a.view(false)).toMatchObject([{ status: "sent" }]));
    const [message] = a.view(false);
    expect(message?.content).toEqual([
      {
        type: "text",
        text: [{ kind: "paragraph", inlines: [{ kind: "text", text: "hi https://x.io" }] }],
      },
    ]);
    expect(
      directChatActionsOf(
        message!,
        directOf({ nowMs: Date.parse(message!.createdAt), sendLocked: true }),
      ),
    ).not.toContain("reply");
  });

  it("发送失败 → retry；未送达（策略拒收）→ discard", () => {
    const base = {
      id: "m",
      seq: null,
      author: { kind: "human" as const, id: A },
      content: [],
      replyTo: null,
      reactions: [],
      statusReason: null,
      edited: false,
      removed: null,
      underReview: null,
      createdAt: "2026-11-08T00:00:00.000Z",
    };
    expect(directChatActionsOf({ ...base, status: "failed" }, directOf())).toEqual(["retry"]);
    expect(
      directChatActionsOf(
        { ...base, status: "rejected", statusReason: "peer-unreachable" },
        directOf(),
      ),
    ).toEqual(["discard"]);
  });
});
