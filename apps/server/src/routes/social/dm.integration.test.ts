/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 私信切入点 1（SIGLA-2134，ADR-0252）：真 workerd，两条真实 users 会话经 Worker 入口调 availability / open、
// 连会话 WS 与收件箱 WS，只断言用户看得到的返回值与帧。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DM_READ_FRAME, DM_TYPING_FRAME } from "@sigla/social/contract";
import { type ChannelMessageView, type InboxEntryView } from "@sigla/social/server";

import { resetUsers, SETTLE_WAIT } from "../users/testing/pairingTestKit";
import type { InboxDeliverer, SocialDirectConversation } from "./SocialDirectConversation";
import {
  availability,
  block,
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
  social,
  socketRequest,
  type DmUser,
  type InboxFrameShape,
} from "./testing/dmTestKit";
import { createGroup, flushGroupProjections, joinGroup, resetGroups } from "./testing/groupTestKit";

// 首次唤醒要在 workerd 里冷加载整个 Worker 模块（本机实测 ~7s），超过 vitest 默认 5s。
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

describe("availability（无副作用）", () => {
  it(
    "互相关注 → direct；对方没关注我 → request；对自己 / 未命名 / 屏蔽 → denied",
    async () => {
      const [a, b] = await mutualPair();
      expect(await availability(a, b)).toBe("direct");
      const stranger = await dmUser();
      expect(await availability(stranger, a)).toBe("request");
      expect(await availability(a, a)).toBe("denied");
      const unnamed = await dmUser({ named: false });
      expect(await availability(a, unnamed)).toBe("denied");
      await block(b, a);
      expect(await availability(a, b)).toBe("denied");
      expect(await availability(b, a)).toBe("denied");
    },
    TIMEOUT_MS,
  );

  it(
    "denied 时 open 回 403 DM_UNAVAILABLE；未登录 401",
    async () => {
      const a = await dmUser();
      const unnamed = await dmUser({ named: false });
      const response = await social("/dm/open", "POST", { peer: unnamed.userId }, a.token);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ error: "DM_UNAVAILABLE" });
      expect((await social(`/dm/availability?peer=${a.userId}`)).status).toBe(401);
    },
    TIMEOUT_MS,
  );
});

describe("open（幂等 get-or-create）", () => {
  it(
    "双方各自 open 得到同一个会话；没人发言前谁的列表里都没有它",
    async () => {
      const [a, b] = await mutualPair();
      const fromA = await openDm(a, b);
      const fromB = await openDm(b, a);
      expect(fromA).toMatchObject({ peerId: b.userId, mode: "direct" });
      expect(fromB.conversationId).toBe(fromA.conversationId);
      expect((await openDm(a, b)).conversationId).toBe(fromA.conversationId);
      for (const user of [a, b]) {
        const { socket, sync } = await connectInbox(user);
        expect(sync).toMatchObject({ mode: "reset", entries: [] });
        socket.close();
      }
    },
    TIMEOUT_MS,
  );

  it(
    "双方同在某群（SOCIAL_DB 成员投影）→ open 回 sharedGroup=true；不同群 false（SIGLA-2304）",
    async () => {
      await resetGroups();
      const [a, b] = await mutualPair();
      expect((await openDm(a, b)).sharedGroup).toBe(false);
      const { groupId } = await createGroup(a, "Shared group");
      await joinGroup(b, groupId);
      await flushGroupProjections(groupId);
      expect((await openDm(a, b)).sharedGroup).toBe(true);
      // 收件人自己 open 也拿得到（两壳都用同一个响应渲染请求卡）。
      expect((await openDm(b, a)).sharedGroup).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "会话门先于入参（SIG-226）：未认证的坏体回 401，不回 400；登录后同一坏体才是 400 VALIDATION_ERROR",
    async () => {
      const [a, b] = await mutualPair();
      const bad = { peer: b.userId, extra: true };
      const anonymous = await social("/dm/open", "POST", bad);
      expect(anonymous.status).toBe(401);
      expect(await anonymous.json()).not.toEqual({ error: "VALIDATION_ERROR" });
      const forged = await social("/dm/open", "POST", bad, "x".repeat(43));
      expect(forged.status).toBe(401);
      const signedIn = await social("/dm/open", "POST", bad, a.token);
      expect([signedIn.status, await signedIn.json()]).toEqual([
        400,
        { error: "VALIDATION_ERROR" },
      ]);
    },
    TIMEOUT_MS,
  );
});

describe("互发纯文本（曳光弹旅程）", () => {
  it(
    "A 发 → B 列表实时出现（预览 + 未读）→ B 打开看到、已读清零 → B 回复 A 实时收到",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const inboxA = await connectInbox(a);
      const inboxB = await connectInbox(b);
      const convA = await connectConversation(a, conversationId);
      expect(convA.sync).toMatchObject({ mode: "reset", messages: [], readBoundary: 0 });

      const sent = await sendText(convA.socket, "  gm, long BTC?  ");
      expect(sent.ok).toBe(true);
      const message = (sent.result as { message: ChannelMessageView }).message;
      expect(message).toMatchObject({ senderId: a.userId, body: "gm, long BTC?", seq: 1 });

      const rowB = await inboxB.socket.next<InboxFrameShape>(isInboxDelta);
      expect(rowB.entries[0]).toMatchObject({
        conversationId,
        peerId: a.userId,
        preview: "gm, long BTC?",
        unreadCount: 1,
        folder: "primary",
      });
      const rowA = await inboxA.socket.next<InboxFrameShape>(isInboxDelta);
      expect(rowA.entries[0]).toMatchObject({ peerId: b.userId, unreadCount: 0 });

      const convB = await connectConversation(b, conversationId);
      expect(convB.sync.messages.map((m) => m.body)).toEqual(["gm, long BTC?"]);
      expect(convB.sync.readBoundary).toBe(0);
      expect((await convB.socket.rpc("markRead", { seq: message.seq })).ok).toBe(true);
      const readRow = await inboxB.socket.next<InboxFrameShape>(isInboxDelta);
      expect(readRow.entries[0]).toMatchObject({ unreadCount: 0, readSeq: 1 });

      const withEntities = await convA.socket.rpc("send", {
        messageId: clientUlid(),
        body: `@${b.userId} $BTC https://x.io/a`,
        entities: [
          {
            kind: "mention",
            start: 0,
            end: 1 + b.userId.length,
            target: { kind: "user", id: b.userId },
          },
          { kind: "cashtag", start: 2 + b.userId.length, end: 6 + b.userId.length, symbol: "BTC" },
        ],
      });
      expect(withEntities.ok).toBe(true);
      expect((withEntities.result as { message: ChannelMessageView }).message.entities).toEqual([
        {
          kind: "mention",
          start: 0,
          end: 1 + b.userId.length,
          target: { kind: "user", id: b.userId },
        },
        { kind: "cashtag", start: 2 + b.userId.length, end: 6 + b.userId.length, symbol: "BTC" },
        {
          kind: "link",
          start: 7 + b.userId.length,
          end: 21 + b.userId.length,
          href: "https://x.io/a",
        },
      ]);

      expect((await sendText(convB.socket, "yes, 5x")).ok).toBe(true);
      const live = await convA.socket.next<{ type: string; messages: ChannelMessageView[] }>(
        (frame) =>
          isChannelDelta(frame) &&
          (frame["messages"] as ChannelMessageView[]).some((m) => m.senderId === b.userId),
      );
      expect(live.messages.map((m) => m.body)).toEqual(["yes, 5x"]);
      const replyRow = await inboxA.socket.next<InboxFrameShape>(
        (frame) =>
          isInboxDelta(frame) && (frame["entries"] as InboxEntryView[])[0]?.unreadCount === 1,
      );
      expect(replyRow.entries[0]).toMatchObject({ preview: "yes, 5x", lastSenderId: b.userId });

      for (const socket of [inboxA.socket, inboxB.socket, convA.socket, convB.socket])
        socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "同一 messageId 重发不产生第二条，对方只看到一条",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const id = clientUlid();
      const first = await sendText(convA.socket, "once", id);
      const again = await sendText(convA.socket, "once", id);
      expect(again.result).toEqual(first.result);
      const convB = await connectConversation(b, conversationId);
      expect(convB.sync.messages.map((m) => m.id)).toEqual([id]);
      convA.socket.close();
      convB.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "每连接令牌桶：突发 10 条之后的发送被拒 RATE_LIMITED",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      // 冻结桶的时钟：「突发」按条数验，不靠发得够快（负载下 11 次往返超过 1 秒，桶会回填一枚）
      const frozenAt = Date.now();
      await runInDurableObject(
        env.SOCIAL_DIRECT_CONVERSATION.getByName(conversationId),
        (instance: SocialDirectConversation) => {
          (instance as unknown as { bucketNow: () => number }).bucketNow = () => frozenAt;
        },
      );
      const results = [];
      for (let i = 0; i < 11; i++) results.push(await sendText(convA.socket, `m${i}`));
      expect(results.slice(0, 10).every((r) => r.ok)).toBe(true);
      expect(results[10]).toMatchObject({ ok: false, error: "RATE_LIMITED" });
      convA.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "会话 WS：非成员与畸形 ID 一律 404，没凭据 401",
    async () => {
      const [a, b] = await mutualPair();
      const outsider = await dmUser();
      const { conversationId } = await openDm(a, b);
      expect((await socketRequest(`/dm/${conversationId}/socket`, outsider.token)).status).toBe(
        404,
      );
      expect((await socketRequest(`/dm/not-a-conversation/socket`, a.token)).status).toBe(404);
      expect((await socketRequest(`/dm/${conversationId}/socket`, null)).status).toBe(401);
    },
    TIMEOUT_MS,
  );
});

describe("收件箱续传", () => {
  it(
    "带 rev 游标重连只收游标之后变过的行；游标超前于日志头 → 全量重建",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      // 等投递落到 B 的收件箱（alarm 异步），取那一刻的日志头作游标。
      const settled = async (preview: string) => {
        let rev = 0;
        await vi.waitFor(async () => {
          const inbox = await connectInbox(b);
          inbox.socket.close();
          expect(inbox.sync.entries[0]?.preview).toBe(preview);
          rev = inbox.sync.rev;
        }, SETTLE_WAIT);
        return rev;
      };
      await sendText(convA.socket, "one");
      const cursor = await settled("one");
      await sendText(convA.socket, "two");
      await settled("two");
      const resumed = await connectInbox(b, cursor);
      expect(resumed.sync).toMatchObject({
        mode: "delta",
        entries: [{ preview: "two", unreadCount: 2 }],
      });
      const ahead = await connectInbox(b, resumed.sync.rev + 50);
      expect(ahead.sync).toMatchObject({ mode: "reset", entries: [{ preview: "two" }] });
      convA.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("已读回执与正在输入（SIGLA-2136）", () => {
  type WireFrame = Record<string, unknown> & { readonly type: string };
  type ReadFrameShape = WireFrame & {
    readonly type: string;
    readonly userId: string;
    readonly seq: number;
    readonly at: string | null;
    readonly visible: boolean;
  };
  type TypingFrameShape = WireFrame & {
    readonly type: string;
    readonly userId: string;
    readonly typing: boolean;
    readonly expiresAt: string | null;
  };
  const isRead = (frame: { type: string }) => frame.type === DM_READ_FRAME;
  const isTyping = (frame: { type: string }) => frame.type === DM_TYPING_FRAME;

  async function setReadReceipts(user: DmUser, readReceipts: boolean): Promise<void> {
    const response = await social("/settings", "PATCH", { readReceipts }, user.token);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ readReceipts });
  }

  it(
    "B 读过 → A 实时收到已读帧；B 的另一台设备经收件箱同步清角标与未读",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      const inboxB2 = await connectInbox(b);
      const inboxB = await connectInbox(b);
      const message = (await sendText(convA.socket, "gm")).result as {
        message: ChannelMessageView;
      };
      expect(message.message.seq).toBe(1);

      const unread = await inboxB2.socket.next<InboxFrameShape>(
        (frame) =>
          isInboxDelta(frame) && (frame["entries"] as InboxEntryView[])[0]?.unreadCount === 1,
      );
      expect(unread.entries[0]).toMatchObject({ readSeq: 0, unreadCount: 1 });
      expect((await convB.socket.rpc("markRead", { seq: message.message.seq })).ok).toBe(true);

      const receipt = await convA.socket.next<ReadFrameShape>(
        (frame) => isRead(frame) && frame["seq"] === 1,
      );
      expect(receipt).toMatchObject({ userId: b.userId, seq: 1, visible: true });
      expect(receipt.at).toEqual(expect.any(String));
      // 另一台设备：已读回执对它是收件箱投影，不清别人的列表。
      const cleared = await inboxB2.socket.next<InboxFrameShape>(
        (frame) =>
          isInboxDelta(frame) && (frame["entries"] as InboxEntryView[])[0]?.unreadCount === 0,
      );
      expect(cleared.entries[0]).toMatchObject({ readSeq: 1, unreadCount: 0 });
      for (const socket of [convA.socket, convB.socket, inboxB.socket, inboxB2.socket])
        socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "已读只前进：回退的 seq 不广播、不后退",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      await sendText(convA.socket, "one");
      await sendText(convA.socket, "two");
      expect((await convB.socket.rpc("markRead", { seq: 2 })).ok).toBe(true);
      expect(
        await convA.socket.next<ReadFrameShape>((frame) => isRead(frame) && frame["seq"] === 2),
      ).toMatchObject({ userId: b.userId, seq: 2, visible: true });
      // 先等收件箱投影追上 2（outbox 异步），之后读到的不是 2 才说明回退被写进去了
      await vi.waitFor(async () => {
        const settled = await connectInbox(b);
        settled.socket.close();
        expect(settled.sync.entries[0]?.readSeq).toBe(2);
      }, SETTLE_WAIT);
      // 回退：接口成功但不写、不广播。
      const framesBefore = convA.socket.frames.filter(isRead).length;
      expect((await convB.socket.rpc("markRead", { seq: 1 })).ok).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 150));
      const inbox = await connectInbox(b);
      expect(inbox.sync.entries[0]?.readSeq).toBe(2);
      expect(convA.socket.frames.filter(isRead)).toHaveLength(framesBefore);
      for (const socket of [convA.socket, convB.socket, inbox.socket]) socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "对等矩阵：任一方关掉回执，双方都看不到已读；我读到哪恒记、自己角标照常清",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);
      await sendText(convA.socket, "one");
      expect((await convB.socket.rpc("markRead", { seq: 1 })).ok).toBe(true);
      expect(
        await convA.socket.next<ReadFrameShape>(
          (frame) => isRead(frame) && frame["seq"] === 1 && frame["visible"] === true,
        ),
      ).toMatchObject({ userId: b.userId, seq: 1, visible: true });

      // B 关掉：A 的通知立刻变成不可见（回溯生效，不用等重连）。
      await setReadReceipts(b, false);
      expect(
        await convA.socket.next<ReadFrameShape>(
          (frame) => isRead(frame) && frame["seq"] === 1 && frame["visible"] === false,
        ),
      ).toMatchObject({ userId: b.userId, seq: 1, visible: false });

      // 仍照常记 B 读到哪：新消息读掉后 B 的收件箱未读清零，但 A 仍看不到已读。
      const second = (await sendText(convA.socket, "two")).result as {
        message: ChannelMessageView;
      };
      expect((await convB.socket.rpc("markRead", { seq: second.message.seq })).ok).toBe(true);
      // 收件箱行经 outbox 异步投影：按条件等它追上（负载下 markRead 回执先到、投影后到）
      await vi.waitFor(async () => {
        const inbox = await connectInbox(b);
        inbox.socket.close();
        expect(inbox.sync.entries[0]).toMatchObject({ readSeq: 2, unreadCount: 0 });
      }, SETTLE_WAIT);
      expect(
        await convA.socket.next<ReadFrameShape>(
          (frame) => isRead(frame) && frame["seq"] === 2 && frame["visible"] === false,
        ),
      ).toMatchObject({ userId: b.userId, seq: 2, visible: false });

      // A 也关掉：B（在线）同样看不到 A 的已读。
      await setReadReceipts(a, false);
      expect(
        await convB.socket.next<ReadFrameShape>(
          (frame) =>
            isRead(frame) &&
            frame["userId"] === a.userId &&
            frame["seq"] === 2 &&
            frame["visible"] === false,
        ),
      ).toMatchObject({ userId: a.userId, seq: 2, visible: false });

      for (const socket of [convA.socket, convB.socket]) socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "关掉回执后新连接的握手仍按对等隐藏历史已读；打开后恢复",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      await sendText(convA.socket, "one");
      const convB = await connectConversation(b, conversationId);
      expect((await convB.socket.rpc("markRead", { seq: 1 })).ok).toBe(true);
      convB.socket.close();
      convA.socket.close();

      await setReadReceipts(b, false);
      const reopened = await connectConversation(a, conversationId);
      const hidden = await reopened.socket.next<ReadFrameShape>(isRead);
      expect(hidden).toMatchObject({ userId: b.userId, seq: 1, visible: false });
      reopened.socket.close();

      await setReadReceipts(b, true);
      const again = await connectConversation(a, conversationId);
      expect(await again.socket.next<ReadFrameShape>(isRead)).toMatchObject({
        userId: b.userId,
        seq: 1,
        visible: true,
      });
      again.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "正在输入：只走会话 WS、全量替换、TTL 30 秒、不落库",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      const convB = await connectConversation(b, conversationId);

      const startedAt = Date.now();
      expect((await convA.socket.rpc("typing", { typing: true })).ok).toBe(true);
      const typing = await convB.socket.next<TypingFrameShape>(isTyping);
      expect(typing).toMatchObject({ userId: a.userId, typing: true });
      const expiresAt = Date.parse(typing.expiresAt ?? "");
      expect(expiresAt - startedAt).toBeGreaterThanOrEqual(29_000);
      expect(expiresAt - startedAt).toBeLessThanOrEqual(31_000);
      // 不回声给自己。
      expect(convA.socket.frames.filter(isTyping)).toHaveLength(0);

      // 全量替换：直接停止也只有一个状态，接收端拿到 false 即清。
      expect((await convA.socket.rpc("typing", { typing: false })).ok).toBe(true);
      expect(await convB.socket.next<TypingFrameShape>(isTyping)).toMatchObject({
        userId: a.userId,
        typing: false,
        expiresAt: null,
      });

      // 发出消息即停止输入。
      expect((await convA.socket.rpc("typing", { typing: true })).ok).toBe(true);
      await convB.socket.next<TypingFrameShape>(
        (frame) => isTyping(frame) && frame["typing"] === true,
      );
      await sendText(convA.socket, "hello");
      expect(await convB.socket.next<TypingFrameShape>(isTyping)).toMatchObject({
        userId: a.userId,
        typing: false,
      });

      // 断开即停止：B 断线后 A 不再看到输入。
      expect((await convB.socket.rpc("typing", { typing: true })).ok).toBe(true);
      await convA.socket.next<TypingFrameShape>(
        (frame) => isTyping(frame) && frame["typing"] === true,
      );
      convB.socket.close();
      expect(await convA.socket.next<TypingFrameShape>(isTyping)).toMatchObject({
        userId: b.userId,
        typing: false,
      });

      // 不落库：重连的握手帧里没有输入态（同步帧只有消息与已读分界）。
      const reconnect = await connectConversation(b, conversationId);
      expect(reconnect.sync.messages.map((m) => m.body)).toEqual(["hello"]);
      expect(reconnect.socket.frames.filter(isTyping)).toHaveLength(0);
      convA.socket.close();
      reconnect.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "输入态在 TTL 内对新连接可见（握手补发剩余时长）",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const convA = await connectConversation(a, conversationId);
      expect((await convA.socket.rpc("typing", { typing: true })).ok).toBe(true);
      const convB = await connectConversation(b, conversationId);
      const typing = await convB.socket.next<TypingFrameShape>(isTyping);
      expect(typing).toMatchObject({ userId: a.userId, typing: true });
      expect(Date.parse(typing.expiresAt ?? "")).toBeGreaterThan(Date.now());
      convA.socket.close();
      convB.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "社交设置：GET 默认值、PATCH 只改本次项、非法值 400、未登录 401",
    async () => {
      const a = await dmUser();
      const get = await social("/settings", "GET", undefined, a.token);
      expect(get.status).toBe(200);
      expect(await get.json()).toEqual({
        dmPolicy: "everyone",
        readReceipts: true,
        dmPushPreview: true,
        groupInvitePolicy: "everyone",
      });
      const patched = await social(
        "/settings",
        "PATCH",
        { readReceipts: false, dmPushPreview: false },
        a.token,
      );
      expect(patched.status).toBe(200);
      expect(await patched.json()).toMatchObject({ readReceipts: false, dmPushPreview: false });
      expect(await (await social("/settings", "GET", undefined, a.token)).json()).toMatchObject({
        readReceipts: false,
        dmPolicy: "everyone",
      });
      expect((await social("/settings", "PATCH", { dmPolicy: "mutuals" }, a.token)).status).toBe(
        400,
      );
      expect((await social("/settings", "GET")).status).toBe(401);
    },
    TIMEOUT_MS,
  );
});

describe("outbox 故障注入", () => {
  it(
    "收件箱暂不可达：消息照常落库与回 ack，恢复后对方列表最终一致",
    async () => {
      const [a, b] = await mutualPair();
      const { conversationId } = await openDm(a, b);
      const stub = env.SOCIAL_DIRECT_CONVERSATION.getByName(conversationId);
      let failing = true;
      await runInDurableObject(stub, (instance: SocialDirectConversation) => {
        const original = (instance as unknown as { deliver: InboxDeliverer }).deliver;
        (instance as unknown as { deliver: InboxDeliverer }).deliver = (recipientId, update) =>
          failing && recipientId === b.userId
            ? Promise.reject(new Error("inbox unreachable"))
            : original(recipientId, update);
      });
      const convA = await connectConversation(a, conversationId);
      expect((await sendText(convA.socket, "are you there?")).ok).toBe(true);
      await runDurableObjectAlarm(stub);
      expect((await connectInbox(b)).sync.entries).toEqual([]);

      failing = false;
      // 失败后退避 1 秒才再到期。
      await new Promise((resolve) => setTimeout(resolve, 1100));
      await runDurableObjectAlarm(stub);
      const inbox = await connectInbox(b);
      expect(inbox.sync.entries).toMatchObject([{ preview: "are you there?", unreadCount: 1 }]);
      convA.socket.close();
    },
    TIMEOUT_MS,
  );
});
