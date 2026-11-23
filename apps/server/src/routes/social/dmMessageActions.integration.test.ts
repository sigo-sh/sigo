/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 私信消息操作切入点 1（SIGLA-2139，ADR-0252 §5 / §12 / §13）：真 workerd，两条真实 users 会话经 Worker 入口开会话、
// 连会话 WS 与收件箱 WS，只断言用户看得到的结果：RPC 错误码、增量帧里的消息、收件箱预览。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import type { ChannelMessageView, InboxEntryView } from "@sigla/social/server";

import { resetUsers } from "../users/testing/pairingTestKit";
import {
  clientUlid,
  connectConversation,
  connectInbox,
  dmUser,
  follow,
  isChannelDelta,
  isInboxDelta,
  openDm,
  resetSocial,
  sendText,
  type DmUser,
  type InboxFrameShape,
} from "./testing/dmTestKit";

const TIMEOUT_MS = 30_000;

async function mutualPair(): Promise<[DmUser, DmUser]> {
  const a = await dmUser();
  const b = await dmUser();
  await follow(a, b);
  await follow(b, a);
  return [a, b];
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
});

/**
 * 造一条「15 分钟前发出」的消息（测试夹具）：`created_at` 是不可变列（触发器拦改），只能按同步协议直接插一条旧时刻的行，
 * 再让客户端重连握手取到它。这样超时限的判定仍然只经 RPC 的错误码观察。
 */
async function seedOldMessage(conversationId: string, senderId: string): Promise<number> {
  const stub = env.SOCIAL_DIRECT_CONVERSATION.getByName(conversationId);
  return runInDurableObject(stub, (_instance, state) => {
    let seq = 0;
    state.storage.transactionSync(() => {
      state.storage.sql.exec(
        "UPDATE channel_head SET version = version + 1, last_seq = last_seq + 1 WHERE id = 1",
      );
      const head = state.storage.sql
        .exec<{ version: number; last_seq: number }>(
          "SELECT version, last_seq FROM channel_head WHERE id = 1",
        )
        .one();
      state.storage.sql.exec(
        "INSERT INTO messages (seq, message_id, version, sender_id, kind, body, created_at) VALUES (?, ?, ?, ?, 'text', ?, ?)",
        head.last_seq,
        clientUlid(),
        head.version,
        senderId,
        "old message",
        "2020-01-01T00:00:00.000Z",
      );
      seq = head.last_seq;
    });
    return seq;
  });
}

function deltaMessage(
  socket: Awaited<ReturnType<typeof connectConversation>>["socket"],
  seq: number,
  matches: (message: ChannelMessageView) => boolean = () => true,
) {
  return socket.next<{ type: string; messages: ChannelMessageView[] }>(
    (frame) =>
      isChannelDelta(frame) &&
      (frame["messages"] as ChannelMessageView[]).some(
        (message) => message.seq === seq && matches(message),
      ),
  );
}

describe("编辑（15 分钟内，服务端判定）", () => {
  it(
    "编辑自己的消息：双方实时收到新正文与 editedAt，收件箱预览同事务改写",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const inboxB = await connectInbox(b);
      const sent = (await sendText(convA.socket, "gm, long BTC?")).result as {
        message: ChannelMessageView;
      };

      expect(
        (await convA.socket.rpc("edit", { seq: sent.message.seq, body: "gm, long ETH?" })).ok,
      ).toBe(true);
      const live = await deltaMessage(convB.socket, sent.message.seq, (m) => m.editedAt !== null);
      expect(live.messages[0]).toMatchObject({
        body: "gm, long ETH?",
        editedAt: expect.any(String),
      });

      // 收件箱预览：outbox 投递后是编辑后的正文（等 alarm 跑完再连）。
      await runDurableObjectAlarm(env.SOCIAL_DIRECT_CONVERSATION.getByName(conversationId));
      const delivered = await inboxB.socket.next<InboxFrameShape>(
        (frame) =>
          isInboxDelta(frame) &&
          (frame["entries"] as InboxEntryView[])[0]?.preview === "gm, long ETH?",
      );
      expect(delivered.entries[0]).toMatchObject({ preview: "gm, long ETH?", unreadCount: 1 });

      for (const socket of [convA.socket, convB.socket, inboxB.socket]) socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "编辑带 entities：mention / cashtag 落在新正文区间；非法实体 BAD_REQUEST（SIG-255）",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const sent = (
        await convA.socket.rpc("send", {
          messageId: clientUlid(),
          body: "@bob $BTC gm",
          entities: [
            { kind: "mention", start: 0, end: 4, target: { kind: "user", id: b.userId } },
            { kind: "cashtag", start: 5, end: 9, symbol: "BTC" },
          ],
        })
      ).result as { message: ChannelMessageView };
      await deltaMessage(convB.socket, sent.message.seq);

      const edited = await convA.socket.rpc("edit", {
        seq: sent.message.seq,
        body: "gm @bob $BTC",
        entities: [
          { kind: "mention", start: 3, end: 7, target: { kind: "user", id: b.userId } },
          { kind: "cashtag", start: 8, end: 12, symbol: "BTC" },
        ],
      });
      expect(edited).toMatchObject({
        ok: true,
        result: {
          message: {
            body: "gm @bob $BTC",
            entities: [
              { kind: "mention", start: 3, end: 7, target: { kind: "user", id: b.userId } },
              { kind: "cashtag", start: 8, end: 12, symbol: "BTC" },
            ],
          },
        },
      });
      // 区间越出正文 / 提及不是会话成员：与发送同一套校验，整条拒收。
      expect(
        (
          await convA.socket.rpc("edit", {
            seq: sent.message.seq,
            body: "gm",
            entities: [
              { kind: "mention", start: 0, end: 4, target: { kind: "user", id: b.userId } },
            ],
          })
        ).error,
      ).toBe("BAD_REQUEST");
      expect(
        (
          await convA.socket.rpc("edit", {
            seq: sent.message.seq,
            body: "@nobody gm",
            entities: [{ kind: "mention", start: 0, end: 7, target: { kind: "user", id: "x" } }],
          })
        ).error,
      ).toBe("BAD_REQUEST");

      for (const socket of [convA.socket, convB.socket]) socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "只能改自己的（NOT_SENDER）；不存在 → MESSAGE_NOT_FOUND；超过 15 分钟 → EDIT_WINDOW_CLOSED",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const sent = (await sendText(convA.socket, "gm")).result as { message: ChannelMessageView };

      expect(
        (await convB.socket.rpc("edit", { seq: sent.message.seq, body: "mine now" })).error,
      ).toBe("NOT_SENDER");
      expect((await convA.socket.rpc("edit", { seq: 999, body: "x" })).error).toBe(
        "MESSAGE_NOT_FOUND",
      );
      // 15 分钟前的那条：服务端判超时。
      const oldSeq = await seedOldMessage(conversationId, a.userId);
      const reopened = await connectConversation(a, conversationId);
      expect(reopened.sync.messages.some((message) => message.seq === oldSeq)).toBe(true);
      expect((await reopened.socket.rpc("edit", { seq: oldSeq, body: "too late" })).error).toBe(
        "EDIT_WINDOW_CLOSED",
      );

      for (const socket of [convA.socket, convB.socket, reopened.socket]) socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("撤回（双方墓碑 + 预览改写）", () => {
  it(
    "撤回：双方收到墓碑（正文清空、deletedAt 有值），收件箱未读清零、预览标记已撤回",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const inboxB = await connectInbox(b);
      const sent = (await sendText(convA.socket, "oops, wrong chat")).result as {
        message: ChannelMessageView;
      };
      // 先让 B 的收件箱收到那条（未读 1）。
      await inboxB.socket.next<InboxFrameShape>(
        (frame) =>
          isInboxDelta(frame) &&
          (frame["entries"] as InboxEntryView[])[0]?.preview === "oops, wrong chat",
      );

      expect((await convA.socket.rpc("unsend", { seq: sent.message.seq })).ok).toBe(true);
      const tombstone = await deltaMessage(
        convB.socket,
        sent.message.seq,
        (m) => m.deletedAt !== null,
      );
      expect(tombstone.messages[0]).toMatchObject({
        body: null,
        cardPayloadJson: null,
        deletedAt: expect.any(String),
        reactions: [],
      });

      const rewritten = await inboxB.socket.next<InboxFrameShape>(
        (frame) =>
          isInboxDelta(frame) &&
          (frame["entries"] as InboxEntryView[])[0]?.lastMessageUnsent === true,
      );
      expect(rewritten.entries[0]).toMatchObject({
        preview: null,
        lastMessageUnsent: true,
        unreadCount: 0,
      });

      for (const socket of [convA.socket, convB.socket, inboxB.socket]) socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "超过 15 分钟撤回 → UNSEND_WINDOW_CLOSED；别人的消息 → NOT_SENDER",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const sent = (await sendText(convA.socket, "gm")).result as { message: ChannelMessageView };

      expect((await convB.socket.rpc("unsend", { seq: sent.message.seq })).error).toBe(
        "NOT_SENDER",
      );
      const oldSeq = await seedOldMessage(conversationId, a.userId);
      expect((await convA.socket.rpc("unsend", { seq: oldSeq })).error).toBe(
        "UNSEND_WINDOW_CLOSED",
      );

      for (const socket of [convA.socket, convB.socket]) socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("表情", () => {
  it(
    "加 / 取消表情双方实时可见；同一 emoji 不去重造第二条；撤回后加表情返回 MESSAGE_NOT_FOUND",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const sent = (await sendText(convA.socket, "gm")).result as { message: ChannelMessageView };
      const seq = sent.message.seq;

      expect((await convA.socket.rpc("react", { seq, emoji: "👍", active: true })).ok).toBe(true);
      const first = await deltaMessage(convB.socket, seq, (m) => m.reactions.length > 0);
      expect(first.messages[0]?.reactions).toEqual([{ emoji: "👍", userIds: [a.userId] }]);

      expect((await convB.socket.rpc("react", { seq, emoji: "👍", active: true })).ok).toBe(true);
      const both = await deltaMessage(
        convA.socket,
        seq,
        (m) => m.reactions[0]?.userIds.length === 2,
      );
      expect(both.messages[0]?.reactions).toEqual([
        { emoji: "👍", userIds: [a.userId, b.userId].sort() },
      ]);

      expect((await convB.socket.rpc("react", { seq, emoji: "👍", active: false })).ok).toBe(true);
      const removed = await deltaMessage(
        convA.socket,
        seq,
        (m) => m.reactions[0]?.userIds.length === 1,
      );
      expect(removed.messages[0]?.reactions).toEqual([{ emoji: "👍", userIds: [a.userId] }]);

      expect((await convA.socket.rpc("react", { seq, emoji: "", active: true })).error).toBe(
        "INVALID_EMOJI",
      );

      expect((await convA.socket.rpc("unsend", { seq })).ok).toBe(true);
      expect((await convA.socket.rpc("react", { seq, emoji: "😮", active: true })).error).toBe(
        "MESSAGE_NOT_FOUND",
      );

      for (const socket of [convA.socket, convB.socket]) socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("引用回复", () => {
  it(
    "带 replyToSeq 发出：双方收到引用关系；目标不存在 / 已撤回 → MESSAGE_NOT_FOUND",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const target = (await sendText(convA.socket, "long?")).result as {
        message: ChannelMessageView;
      };

      const reply = await convB.socket.rpc("send", {
        messageId: clientUlid(),
        body: "yes",
        replyToSeq: target.message.seq,
      });
      expect(reply.ok).toBe(true);
      expect((reply.result as { message: ChannelMessageView }).message.replyToSeq).toBe(
        target.message.seq,
      );
      const live = await deltaMessage(
        convA.socket,
        target.message.seq + 1,
        (m) => m.replyToSeq === target.message.seq,
      );
      expect(live.messages[0]).toMatchObject({ body: "yes", replyToSeq: target.message.seq });

      expect(
        (
          await convB.socket.rpc("send", {
            messageId: clientUlid(),
            body: "huh",
            replyToSeq: 999,
          })
        ).error,
      ).toBe("MESSAGE_NOT_FOUND");

      expect((await convA.socket.rpc("unsend", { seq: target.message.seq })).ok).toBe(true);
      expect(
        (
          await convB.socket.rpc("send", {
            messageId: clientUlid(),
            body: "huh",
            replyToSeq: target.message.seq,
          })
        ).error,
      ).toBe("MESSAGE_NOT_FOUND");

      for (const socket of [convA.socket, convB.socket]) socket.close();
    },
    TIMEOUT_MS,
  );
});
