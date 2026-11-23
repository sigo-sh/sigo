/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 私信会话管理（SIGLA-2140，ADR-0252 §6）：切入点 1——真 workerd，两条真实 users 会话经 Worker 入口调 open、
// 连会话 WS 与收件箱 WS；置顶上限 / 静音时长 / 清空游标与重现只从 RPC 错误码、收件箱帧与会话同步帧上断言。
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DM_MUTE_FOREVER_UNTIL, DM_PIN_LIMIT, type InboxEntryView } from "@sigla/social/server";

import { resetUsers, SETTLE_WAIT } from "../users/testing/pairingTestKit";
import {
  connectConversation,
  connectInbox,
  dmUser,
  follow,
  openDm,
  resetSocial,
  sendText,
  type DmUser,
} from "./testing/dmTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
});

/** 收件箱里这条会话的行（投递经 outbox alarm，异步）。 */
async function waitForEntry(
  user: DmUser,
  conversationId: string,
  predicate: (entry: InboxEntryView) => boolean = () => true,
): Promise<InboxEntryView> {
  let entry: InboxEntryView | undefined;
  await vi.waitFor(async () => {
    const inbox = await connectInbox(user);
    inbox.socket.close();
    entry = inbox.sync.entries.find((row) => row.conversationId === conversationId);
    expect(entry).toBeDefined();
    expect(predicate(entry as InboxEntryView)).toBe(true);
  }, SETTLE_WAIT);
  return entry as InboxEntryView;
}

/** 收件人已关注发送者 → direct；发送一条消息让双方收件箱都出现这一行。 */
async function directConversationWithMessage(sender: DmUser, recipient: DmUser, body = "gm") {
  await follow(recipient, sender);
  const opened = await openDm(sender, recipient);
  const conversation = await connectConversation(sender, opened.conversationId);
  expect((await sendText(conversation.socket, body)).ok).toBe(true);
  conversation.socket.close();
  return opened.conversationId;
}

describe("置顶", () => {
  it(
    "最多 5 个：第 6 个返回 PIN_LIMIT；取消置顶后可以再置顶，重连仍保持",
    async () => {
      const owner = await dmUser({ established: true });
      const senders = await Promise.all(
        Array.from({ length: 6 }, () => dmUser({ established: true })),
      );
      const conversationIds: string[] = [];
      for (const sender of senders)
        conversationIds.push(await directConversationWithMessage(sender, owner, "hi"));

      const inbox = await connectInbox(owner);
      for (const conversationId of conversationIds.slice(0, DM_PIN_LIMIT)) {
        expect((await inbox.socket.inboxRpc("pin", { conversationId })).ok).toBe(true);
      }
      const rejected = await inbox.socket.inboxRpc("pin", {
        conversationId: conversationIds[DM_PIN_LIMIT],
      });
      expect(rejected).toMatchObject({ ok: false, error: "PIN_LIMIT" });

      // 重连后置顶仍在（事件日志 / 行都已落库）。
      const reconnect = await connectInbox(owner);
      const pinned = reconnect.sync.entries.filter((entry) => entry.pinnedAt !== null);
      expect(pinned).toHaveLength(DM_PIN_LIMIT);

      const freed = conversationIds[0]!;
      expect((await reconnect.socket.inboxRpc("unpin", { conversationId: freed })).ok).toBe(true);
      expect(
        (await reconnect.socket.inboxRpc("pin", { conversationId: conversationIds[DM_PIN_LIMIT] }))
          .ok,
      ).toBe(true);
      inbox.socket.close();
      reconnect.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("静音", () => {
  it(
    "1 小时 / 8 小时 / 永久都落在 mutedUntil；取消后清空，重连保持",
    async () => {
      const owner = await dmUser({ established: true });
      const sender = await dmUser({ established: true });
      const conversationId = await directConversationWithMessage(sender, owner);
      await waitForEntry(owner, conversationId);

      const inbox = await connectInbox(owner);
      const first = await inbox.socket.inboxRpc("mute", { conversationId, duration: "1h" });
      expect(first.ok).toBe(true);
      const oneHour = Date.parse(
        (first.result as { entry: InboxEntryView }).entry.mutedUntil ?? "",
      );
      expect(oneHour).toBeGreaterThan(Date.now() + 3_500_000);
      expect(oneHour).toBeLessThanOrEqual(Date.now() + 3_600_000);

      const eight = await inbox.socket.inboxRpc("mute", { conversationId, duration: "8h" });
      expect(eight.ok).toBe(true);
      expect((eight.result as { entry: InboxEntryView }).entry.mutedUntil).toBeTruthy();

      const forever = await inbox.socket.inboxRpc("mute", { conversationId, duration: "forever" });
      expect((forever.result as { entry: InboxEntryView }).entry.mutedUntil).toBe(
        DM_MUTE_FOREVER_UNTIL,
      );

      const reconnect = await connectInbox(owner);
      expect(
        reconnect.sync.entries.find((entry) => entry.conversationId === conversationId)?.mutedUntil,
      ).toBe(DM_MUTE_FOREVER_UNTIL);

      const unmuted = await reconnect.socket.inboxRpc("mute", {
        conversationId,
        duration: null,
      });
      expect((unmuted.result as { entry: InboxEntryView }).entry.mutedUntil).toBeNull();
      inbox.socket.close();
      reconnect.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "非法时长返回 BAD_REQUEST",
    async () => {
      const owner = await dmUser({ established: true });
      const sender = await dmUser({ established: true });
      const conversationId = await directConversationWithMessage(sender, owner);
      const inbox = await connectInbox(owner);
      expect(await inbox.socket.inboxRpc("mute", { conversationId, duration: "2d" })).toMatchObject(
        { ok: false, error: "BAD_REQUEST" },
      );
      inbox.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("清空记录与重现", () => {
  it(
    "清空只隐藏本人的历史：行从列表消失、打开会话看不到旧消息；新消息到达重新出现；对方不受影响",
    async () => {
      const owner = await dmUser({ established: true });
      const sender = await dmUser({ established: true });
      await follow(owner, sender);
      const opened = await openDm(sender, owner);
      const senderSocket = await connectConversation(sender, opened.conversationId);
      expect((await sendText(senderSocket.socket, "first")).ok).toBe(true);
      expect((await sendText(senderSocket.socket, "second")).ok).toBe(true);
      senderSocket.socket.close();
      await waitForEntry(owner, opened.conversationId, (entry) => entry.preview === "second");

      // 对方的行不动。
      const peerBefore = await waitForEntry(sender, opened.conversationId);
      expect(peerBefore.preview).toBe("second");

      const inbox = await connectInbox(owner);
      expect(
        (await inbox.socket.inboxRpc("clearHistory", { conversationId: opened.conversationId })).ok,
      ).toBe(true);

      // 行还在投影里，但对本人没有可见消息（列表据此隐藏）；清空游标已推到第二条。
      const cleared = await waitForEntry(
        owner,
        opened.conversationId,
        (entry) => entry.lastMessageId === null,
      );
      expect(cleared.preview).toBeNull();
      expect(cleared.unreadCount).toBe(0);

      // 打开会话：同步帧里没有清空前的两条。
      const ownerSocket = await connectConversation(owner, opened.conversationId);
      expect(ownerSocket.sync.messages).toEqual([]);

      // 对方仍能看到全部历史。
      const peerSocket = await connectConversation(sender, opened.conversationId);
      expect(peerSocket.sync.messages.map((message) => message.body)).toEqual(["first", "second"]);

      // 新消息到达 → 会话对本人重新出现，且只显示新消息。
      const senderAgain = await connectConversation(sender, opened.conversationId);
      expect((await sendText(senderAgain.socket, "third")).ok).toBe(true);
      senderAgain.socket.close();
      const reappeared = await waitForEntry(
        owner,
        opened.conversationId,
        (entry) => entry.preview === "third",
      );
      expect(reappeared.lastMessageId).not.toBeNull();
      expect(reappeared.unreadCount).toBe(1);

      const ownerAgain = await connectConversation(owner, opened.conversationId);
      expect(ownerAgain.sync.messages.map((message) => message.body)).toEqual(["third"]);

      inbox.socket.close();
      ownerSocket.socket.close();
      peerSocket.socket.close();
      ownerAgain.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "清空后往前翻页不会翻出清空前的消息",
    async () => {
      const owner = await dmUser({ established: true });
      const sender = await dmUser({ established: true });
      await follow(owner, sender);
      const opened = await openDm(sender, owner);
      const senderSocket = await connectConversation(sender, opened.conversationId);
      for (let index = 0; index < 3; index += 1)
        expect((await sendText(senderSocket.socket, `old-${index}`)).ok).toBe(true);
      senderSocket.socket.close();
      await waitForEntry(owner, opened.conversationId, (entry) => entry.preview === "old-2");

      const inbox = await connectInbox(owner);
      expect(
        (await inbox.socket.inboxRpc("clearHistory", { conversationId: opened.conversationId })).ok,
      ).toBe(true);
      await waitForEntry(owner, opened.conversationId, (entry) => entry.lastMessageId === null);
      inbox.socket.close();

      const senderAgain = await connectConversation(sender, opened.conversationId);
      expect((await sendText(senderAgain.socket, "new")).ok).toBe(true);
      senderAgain.socket.close();
      await waitForEntry(owner, opened.conversationId, (entry) => entry.preview === "new");

      const ownerAgain = await connectConversation(owner, opened.conversationId);
      const page = await ownerAgain.socket.rpc("loadOlder", {
        beforeSeq: ownerAgain.sync.messages[0]?.seq ?? 1,
        limit: 10,
      });
      expect(page.ok).toBe(true);
      expect((page.result as { messages: { body: string | null }[] }).messages).toEqual([]);
      ownerAgain.socket.close();
    },
    TIMEOUT_MS,
  );
});
