// 频道连接器 × 会话 store 的契约测试（SIGLA-1929）：跑在 `/testing` 门的内存假 DO 上（真 schema + 真同步判定）。
// 四个端口：握手（reset / delta / reset_version 作废）、增量帧回流、loadOlder 按 seq、markRead 写 last_read_seq。
import { afterEach, describe, expect, it } from "vitest";

import {
  applyConversationFrame,
  attachConnector,
  conversationStoreFor,
  loadOlderConversation,
  markConversationRead,
  resetConversationStoresForTest,
  startConversationSync,
  unreadDividerOf,
  type ConversationStore,
} from "@sigla/conversation-store";

import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import { createFakeChannelSync } from "../../testing/fakeChannelSync";
import {
  channelConversationKey,
  channelUnreadRuleFor,
  createDirectConversationConnector,
} from "./DirectConversationConnector";

const OWNER = "u1@https://api.test";
const ME = "u1";
const OTHER = "u2";
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

type Store = ConversationStore<ChannelMessageView, number>;
const ids = (store: Store) => store.getState().conversation.messages.map((m) => m.id);

function setup() {
  const channel = createFakeChannelSync({ channelId: "c1" });
  const connector = createDirectConversationConnector(channel.transportFor(ME), "c1");
  const store = conversationStoreFor<ChannelMessageView, number>(
    OWNER,
    channelConversationKey("dm", "c1"),
  );
  return { channel, connector, store };
}

afterEach(() => resetConversationStoresForTest());

describe("握手", () => {
  it("没有副本：reset 推最近 50 条 + hasOlder，readBoundary = 本成员 last_read_seq", async () => {
    const { channel, connector, store } = setup();
    for (let i = 1; i <= 60; i += 1)
      channel.append({ messageId: `m${String(i)}`, senderId: OTHER, body: "x" });
    startConversationSync(store, connector);
    await flush();
    const { conversation, connected } = store.getState();
    expect(connected).toBe(true);
    expect(conversation).toMatchObject({
      syncState: "synced",
      hasOlder: true,
      version: 60,
      readBoundary: 0,
    });
    expect(ids(store)).toHaveLength(50);
    expect(ids(store)[0]).toBe("m11");
  });

  it("有连续副本：delta 只推 since.version 之后新增与被修改的消息", async () => {
    const { channel, connector, store } = setup();
    const a = channel.append({ messageId: "a", senderId: OTHER, body: "a" });
    const b = channel.append({ messageId: "b", senderId: ME, body: "b" });
    // 本地副本：两条，版本 2
    applyConversationFrame(store, {
      kind: "sync",
      mode: "reset",
      messages: [a, b],
      version: 2,
      hasOlder: false,
      readBoundary: 0,
    });
    channel.edit(a.seq, "a-edited");
    channel.append({ messageId: "c", senderId: OTHER, body: "c" });
    startConversationSync(store, connector);
    await flush();
    expect(ids(store)).toEqual(["a", "b", "c"]);
    expect(store.getState().conversation.messages[0]).toMatchObject({
      body: "a-edited",
      version: 3,
    });
    expect(store.getState().conversation.version).toBe(4);
  });

  it("reset_version 越过了副本版本：reset，客户端丢弃副本", async () => {
    const { channel, connector, store } = setup();
    const a = channel.append({ messageId: "a", senderId: OTHER, body: "a" });
    applyConversationFrame(store, {
      kind: "sync",
      mode: "reset",
      messages: [a, { ...a, id: "stale", seq: 99 }],
      version: 1,
      hasOlder: false,
      readBoundary: 0,
    });
    channel.invalidateReplicas();
    startConversationSync(store, connector);
    await flush();
    expect(ids(store)).toEqual(["a"]);
  });

  it("副本末条已不在频道里：reset", async () => {
    const { channel, connector, store } = setup();
    channel.append({ messageId: "a", senderId: OTHER, body: "a" });
    applyConversationFrame(store, {
      kind: "sync",
      mode: "reset",
      messages: [{ id: "ghost", seq: 1, version: 1 } as ChannelMessageView],
      version: 1,
      hasOlder: false,
      readBoundary: 0,
    });
    startConversationSync(store, connector);
    await flush();
    expect(ids(store)).toEqual(["a"]);
  });
});

describe("增量帧回流", () => {
  it("在线时别人发消息 / 编辑消息：delta 进 store，按 id 替换、新 id 追加；停止后不再进帧", async () => {
    const { channel, connector, store } = setup();
    const stop = startConversationSync(store, connector);
    await flush();
    const a = channel.append({ messageId: "a", senderId: OTHER, body: "hi" });
    expect(ids(store)).toEqual(["a"]);
    channel.edit(a.seq, "hi!");
    expect(store.getState().conversation.messages[0]?.body).toBe("hi!");
    expect(ids(store)).toEqual(["a"]);
    stop();
    expect(channel.openConnections()).toBe(0);
    expect(store.getState().connected).toBe(false);
    channel.append({ messageId: "late", senderId: OTHER, body: "late" });
    expect(ids(store)).toEqual(["a"]);
  });
});

describe("loadOlder 按 seq 翻页", () => {
  it("最早一条的 seq 之前的 50 条前插；翻到头 hasOlder = false", async () => {
    const { channel, connector, store } = setup();
    for (let i = 1; i <= 120; i += 1)
      channel.append({ messageId: `m${String(i)}`, senderId: OTHER, body: "x" });
    startConversationSync(store, connector);
    await flush();
    await expect(loadOlderConversation(store)).resolves.toBe("loaded");
    expect(ids(store)[0]).toBe("m21");
    expect(store.getState().conversation.hasOlder).toBe(true);
    await expect(loadOlderConversation(store)).resolves.toBe("loaded");
    expect(ids(store)[0]).toBe("m1");
    expect(store.getState().conversation.hasOlder).toBe(false);
    await expect(loadOlderConversation(store)).resolves.toBe("skipped");
  });

  it("最早一条不在频道里（副本来自别的世界）：游标丢失、作废游标", async () => {
    const { channel, connector, store } = setup();
    channel.append({ messageId: "a", senderId: OTHER, body: "a" });
    applyConversationFrame(store, {
      kind: "sync",
      mode: "reset",
      messages: [{ id: "ghost", seq: 42, version: 1 } as ChannelMessageView],
      version: 1,
      hasOlder: true,
      readBoundary: 0,
    });
    // 不握手，直接挂连接器翻页
    attachConnector(store, connector);
    await expect(loadOlderConversation(store)).resolves.toBe("cursor_lost");
    expect(store.getState().conversation.cursorValid).toBe(false);
  });
});

describe("markRead 与未读规则", () => {
  it("markRead 按消息 seq 写 last_read_seq，只前进；下次握手的 readBoundary 随之变", async () => {
    const { channel, connector, store } = setup();
    channel.append({ messageId: "a", senderId: OTHER, body: "a" });
    channel.append({ messageId: "b", senderId: OTHER, body: "b" });
    channel.append({ messageId: "c", senderId: OTHER, body: "c" });
    const stop = startConversationSync(store, connector);
    await flush();
    const rule = channelUnreadRuleFor(ME);
    expect(unreadDividerOf(store.getState().conversation.messages, 0, rule)).toBe("a");

    await markConversationRead(store, "b");
    expect(channel.lastReadSeqOf(ME)).toBe(2);
    await markConversationRead(store, "a");
    expect(channel.lastReadSeqOf(ME)).toBe(2);
    stop();

    const next = conversationStoreFor<ChannelMessageView, number>(
      "u1@elsewhere",
      channelConversationKey("dm", "c1"),
    );
    startConversationSync(next, createDirectConversationConnector(channel.transportFor(ME), "c1"));
    await flush();
    expect(next.getState().conversation.readBoundary).toBe(2);
    expect(unreadDividerOf(next.getState().conversation.messages, 2, rule)).toBe("c");
  });

  it("自己发的不算未读", () => {
    const rule = channelUnreadRuleFor(ME);
    const mine = { id: "x", seq: 9, senderId: ME } as ChannelMessageView;
    const theirs = { id: "y", seq: 9, senderId: OTHER } as ChannelMessageView;
    expect(rule.isUnread(mine, 0)).toBe(false);
    expect(rule.isInbound(mine)).toBe(false);
    expect(rule.isUnread(theirs, 8)).toBe(true);
    expect(rule.isUnread(theirs, 9)).toBe(false);
  });
});
