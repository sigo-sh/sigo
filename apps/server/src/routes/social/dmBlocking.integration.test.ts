/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 私信屏蔽与注销联动（SIGLA-2141，ADR-0252 §6 / §12）：切入点 1——真 workerd，两条真实 users 会话经 Worker 入口
// 调 availability / open、连会话 WS 与收件箱 WS；只断言用户可观察到的行为（RPC 错误码、连接关闭、收件箱帧、同步帧）。
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type ChannelMessageView, type InboxEntryView } from "@sigla/social/server";

import { resetUsers, SETTLE_WAIT } from "../users/testing/pairingTestKit";
import {
  availability,
  block,
  connectConversation,
  connectInbox,
  deactivate,
  dmUser,
  follow,
  isChannelDelta,
  openDm,
  resetSocial,
  sendText,
  social,
  unblock,
  type DmUser,
} from "./testing/dmTestKit";

const TIMEOUT_MS = 30_000;
const BLOCKED_CLOSE_CODE = 4403;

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

/** 收件人已关注发送者 → direct；发一条消息让双方收件箱都出现这一行，返回会话 ID。 */
async function directConversationWithMessage(sender: DmUser, recipient: DmUser, body = "gm") {
  await follow(recipient, sender);
  const opened = await openDm(sender, recipient);
  expect(opened.readOnly).toBe(false);
  const conversation = await connectConversation(sender, opened.conversationId);
  expect((await sendText(conversation.socket, body)).ok).toBe(true);
  conversation.socket.close();
  return opened.conversationId;
}

describe("屏蔽", () => {
  it(
    "即时生效：对方连接被断开、双方都发不出、屏蔽者列表隐藏；解除后恢复发送且屏蔽期间的消息不补送",
    async () => {
      const blocker = await dmUser({ established: true });
      const blocked = await dmUser({ established: true });
      const conversationId = await directConversationWithMessage(blocker, blocked, "before");
      await waitForEntry(blocker, conversationId);
      await waitForEntry(blocked, conversationId);

      const blockerSocket = await connectConversation(blocker, conversationId);
      const blockedSocket = await connectConversation(blocked, conversationId);

      await block(blocker, blocked);

      // 被屏蔽方的在线连接被服务端断开（自定义关闭码）。
      await expect(blockedSocket.socket.closed).resolves.toBe(BLOCKED_CLOSE_CODE);

      // 屏蔽者仍连着的会话也发不出；被屏蔽方的消息同样不会落库。
      expect(await sendText(blockerSocket.socket, "while blocked")).toMatchObject({
        ok: false,
        error: "BLOCKED",
      });

      // 会话对屏蔽者隐藏；被屏蔽方也进不去（不说明原因）。
      await waitForEntry(blocker, conversationId, (entry) => entry.hiddenAt !== null);
      const blockedOpen = await social("/dm/open", "POST", { peer: blocker.userId }, blocked.token);
      expect(blockedOpen.status).toBe(403);
      expect(await availability(blocked, blocker)).toBe("denied");
      expect(await availability(blocker, blocked)).toBe("denied");

      // 解除屏蔽：恢复可发送、列表恢复可见。
      await unblock(blocker, blocked);
      await waitForEntry(blocker, conversationId, (entry) => entry.hiddenAt === null);
      const reopened = await openDm(blocker, blocked);
      expect(reopened).toMatchObject({ conversationId, readOnly: false });

      // 被屏蔽方重连后的历史里没有「屏蔽期间」那条（服务端拒收，从未落库）。
      const blockedAgain = await connectConversation(blocked, conversationId);
      expect(
        blockedAgain.sync.messages.map((message: ChannelMessageView) => message.body),
      ).not.toContain("while blocked");

      const blockerAgain = await connectConversation(blocker, conversationId);
      expect((await sendText(blockerAgain.socket, "after unblock")).ok).toBe(true);
      const delta = await blockedAgain.socket.next<{
        type: string;
        messages: ChannelMessageView[];
      }>(isChannelDelta);
      expect(delta.messages.map((message) => message.body)).toEqual(["after unblock"]);

      blockerSocket.socket.close();
      blockedAgain.socket.close();
      blockerAgain.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "按方向记：一方解除不会把另一方仍在屏蔽的会话恢复可写",
    async () => {
      const a = await dmUser({ established: true });
      const b = await dmUser({ established: true });
      const conversationId = await directConversationWithMessage(a, b, "hi");
      await waitForEntry(a, conversationId);
      await waitForEntry(b, conversationId);

      await block(a, b);
      await block(b, a);
      await unblock(a, b);

      // b 仍屏蔽 a：a 从会话 DO 直接连（open 会被 403 挡下）也只能读、不能写。
      const socket = await connectConversation(a, conversationId);
      expect(await sendText(socket.socket, "still blocked")).toMatchObject({
        ok: false,
        error: "BLOCKED",
      });

      await unblock(b, a);
      expect((await sendText(socket.socket, "both unblocked")).ok).toBe(true);
      socket.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("注销", () => {
  it(
    "对方注销后会话只读并显示已注销：历史照常可看、发送被拒、不能新开",
    async () => {
      const sender = await dmUser({ established: true });
      const peer = await dmUser({ established: true });
      const conversationId = await directConversationWithMessage(
        sender,
        peer,
        "before deactivation",
      );
      await waitForEntry(sender, conversationId);

      await deactivate(peer);

      // 按钮判定仍是 denied（不说明原因）；已有会话照常进入但只读。
      expect(await availability(sender, peer)).toBe("denied");
      const opened = await social("/dm/open", "POST", { peer: peer.userId }, sender.token);
      expect(opened.status).toBe(200);
      expect(
        await opened.json<{ conversationId: string; mode: string; readOnly: boolean }>(),
      ).toMatchObject({ conversationId, mode: "direct", readOnly: true });

      const socket = await connectConversation(sender, conversationId);
      expect(socket.sync.messages.map((message) => message.body)).toContain("before deactivation");
      expect(await sendText(socket.socket, "after deactivation")).toMatchObject({
        ok: false,
        error: "PEER_DEACTIVATED",
      });

      // 从没开过会话的人不能新开（注销 = 不能发起）。
      const stranger = await dmUser({ established: true });
      const strangerOpen = await social("/dm/open", "POST", { peer: peer.userId }, stranger.token);
      expect(strangerOpen.status).toBe(403);

      socket.socket.close();
    },
    TIMEOUT_MS,
  );
});
