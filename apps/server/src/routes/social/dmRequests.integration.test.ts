/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 消息请求与私信策略三档（SIGLA-2137，ADR-0252 §2 / §3）：切入点 1——真 workerd，两条真实 users 会话经 Worker 入口
// 调 availability / open / settings、连会话 WS 与收件箱 WS，只断言用户看得到的返回值与帧。
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DM_MEMBERS_FRAME, DM_READ_FRAME } from "@sigla/social/contract";
import { type InboxEntryView } from "@sigla/social/server";

import { resetUsers, SETTLE_WAIT } from "../users/testing/pairingTestKit";
import {
  availability,
  block,
  connectConversation,
  connectInbox,
  dmUser,
  follow,
  isInboxDelta,
  openDm,
  resetSocial,
  sendText,
  social,
  type DmUser,
  type InboxFrameShape,
} from "./testing/dmTestKit";

// 首次唤醒要在 workerd 里冷加载整个 Worker 模块，超过 vitest 默认 5s。
const TIMEOUT_MS = 30_000;

type MembersFrameShape = Record<string, unknown> & {
  readonly type: string;
  readonly self: string;
  readonly peer: string;
};
const isMembers = (frame: { type: string }) => frame.type === DM_MEMBERS_FRAME;

async function setPolicy(user: DmUser, dmPolicy: "everyone" | "following" | "nobody") {
  const response = await social("/settings", "PATCH", { dmPolicy }, user.token);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ dmPolicy });
}

/** 等某人收件箱里这条会话的行满足条件（投递经 outbox alarm，异步）。 */
async function inboxEntryOf(user: DmUser, conversationId: string) {
  let entry: InboxEntryView | undefined;
  await vi.waitFor(async () => {
    const inbox = await connectInbox(user);
    inbox.socket.close();
    entry = inbox.sync.entries.find((row) => row.conversationId === conversationId);
    expect(entry).toBeDefined();
  }, SETTLE_WAIT);
  return entry as InboxEntryView;
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
});

describe("陌生人进请求箱", () => {
  it(
    "陌生人 open 得 request；接受前只能发一条纯文本；收件人那行进 requests、发送者看不到已读",
    async () => {
      const stranger = await dmUser({ established: true });
      const trader = await dmUser();
      const opened = await openDm(stranger, trader);
      expect(opened).toMatchObject({ peerId: trader.userId, mode: "request" });

      const inboxTrader = await connectInbox(trader);
      const convS = await connectConversation(stranger, opened.conversationId);
      expect(await convS.socket.next<MembersFrameShape>(isMembers)).toMatchObject({
        self: "accepted",
        peer: "request",
      });
      expect((await sendText(convS.socket, "hi, saw your BTC call")).ok).toBe(true);
      expect(await sendText(convS.socket, "hello??")).toMatchObject({
        ok: false,
        error: "REQUEST_PENDING",
      });

      const row = await inboxTrader.socket.next<InboxFrameShape>(isInboxDelta);
      expect(row.entries[0]).toMatchObject({
        conversationId: opened.conversationId,
        peerId: stranger.userId,
        preview: "hi, saw your BTC call",
        unreadCount: 1,
        folder: "requests",
      });
      expect(await inboxEntryOf(stranger, opened.conversationId)).toMatchObject({
        folder: "primary",
      });

      // 收件人读了请求：发送者收到的已读帧不可见（请求未接受）。
      const convT = await connectConversation(trader, opened.conversationId);
      expect(await convT.socket.next<MembersFrameShape>(isMembers)).toMatchObject({
        self: "request",
        peer: "accepted",
      });
      expect(convT.sync.messages.map((m) => m.body)).toEqual(["hi, saw your BTC call"]);
      expect((await convT.socket.rpc("markRead", { seq: 1 })).ok).toBe(true);
      expect(
        await convS.socket.next((frame) => frame.type === DM_READ_FRAME && frame["seq"] === 1),
      ).toMatchObject({ userId: trader.userId, visible: false });

      for (const socket of [inboxTrader.socket, convS.socket, convT.socket]) socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "接受：双方成员帧转 accepted、行进 primary、发送者不再受限且已读可见",
    async () => {
      const stranger = await dmUser({ established: true });
      const trader = await dmUser();
      const { conversationId } = await openDm(stranger, trader);
      const convS = await connectConversation(stranger, conversationId);
      await sendText(convS.socket, "gm");
      const convT = await connectConversation(trader, conversationId);
      expect((await convT.socket.rpc("markRead", { seq: 1 })).ok).toBe(true);

      expect((await convT.socket.rpc("acceptRequest", {})).ok).toBe(true);
      expect(
        await convS.socket.next<MembersFrameShape>(
          (frame) => isMembers(frame) && frame["peer"] === "accepted",
        ),
      ).toMatchObject({ self: "accepted", peer: "accepted" });
      expect(
        await convS.socket.next(
          (frame) => frame.type === DM_READ_FRAME && frame["visible"] === true,
        ),
      ).toMatchObject({ userId: trader.userId, seq: 1 });
      await vi.waitFor(
        async () => expect((await inboxEntryOf(trader, conversationId)).folder).toBe("primary"),
        SETTLE_WAIT,
      );
      expect((await sendText(convS.socket, "second")).ok).toBe(true);
      // 已接受的不能再「接受」一次
      expect(await convT.socket.rpc("acceptRequest", {})).toMatchObject({
        ok: false,
        error: "NOT_REQUEST",
      });
      convS.socket.close();
      convT.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "回复即接受：收件人在请求里发言，发送者实时收到 accepted、行进 primary",
    async () => {
      const stranger = await dmUser({ established: true });
      const trader = await dmUser();
      const { conversationId } = await openDm(stranger, trader);
      const convS = await connectConversation(stranger, conversationId);
      await sendText(convS.socket, "gm");
      const convT = await connectConversation(trader, conversationId);
      expect((await sendText(convT.socket, "gm, what's up")).ok).toBe(true);
      expect(
        await convS.socket.next<MembersFrameShape>(
          (frame) => isMembers(frame) && frame["peer"] === "accepted",
        ),
      ).toMatchObject({ peer: "accepted" });
      await vi.waitFor(
        async () => expect((await inboxEntryOf(trader, conversationId)).folder).toBe("primary"),
        SETTLE_WAIT,
      );
      expect((await sendText(convS.socket, "thanks")).ok).toBe(true);
      convS.socket.close();
      convT.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "删除：会话对收件人隐藏（无可见消息、未读 0），发送者无感且仍受一条限制",
    async () => {
      const stranger = await dmUser({ established: true });
      const trader = await dmUser();
      const { conversationId } = await openDm(stranger, trader);
      const convS = await connectConversation(stranger, conversationId);
      await sendText(convS.socket, "buy my signals");
      await inboxEntryOf(trader, conversationId);
      const convT = await connectConversation(trader, conversationId);
      expect((await convT.socket.rpc("deleteRequest", {})).ok).toBe(true);
      await vi.waitFor(
        async () =>
          expect(await inboxEntryOf(trader, conversationId)).toMatchObject({
            lastMessageId: null,
            preview: null,
            unreadCount: 0,
          }),
        SETTLE_WAIT,
      );
      expect((await inboxEntryOf(stranger, conversationId)).preview).toBe("buy my signals");
      expect(await sendText(convS.socket, "hello?")).toMatchObject({
        ok: false,
        error: "REQUEST_PENDING",
      });
      // 删除只对待接受的请求有效
      expect(await convS.socket.rpc("deleteRequest", {})).toMatchObject({
        ok: false,
        error: "NOT_REQUEST",
      });
      convS.socket.close();
      convT.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "收件人关注了的人直接进收件箱（direct、primary、不限条数）",
    async () => {
      const friend = await dmUser();
      const trader = await dmUser();
      await follow(trader, friend);
      expect(await availability(friend, trader)).toBe("direct");
      const { conversationId, mode } = await openDm(friend, trader);
      expect(mode).toBe("direct");
      const conv = await connectConversation(friend, conversationId);
      expect((await sendText(conv.socket, "one")).ok).toBe(true);
      expect((await sendText(conv.socket, "two")).ok).toBe(true);
      expect((await inboxEntryOf(trader, conversationId)).folder).toBe("primary");
      conv.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("私信策略三档", () => {
  it(
    "everyone：陌生人 request；following：只放行我关注的人；nobody：谁都不行——denied 不区分原因",
    async () => {
      const trader = await dmUser();
      const stranger = await dmUser();
      const friend = await dmUser();
      await follow(trader, friend);

      expect(await availability(stranger, trader)).toBe("request");
      expect(await availability(friend, trader)).toBe("direct");

      await setPolicy(trader, "following");
      expect(await availability(stranger, trader)).toBe("denied");
      expect(await availability(friend, trader)).toBe("direct");
      const refused = await social("/dm/open", "POST", { peer: trader.userId }, stranger.token);
      expect(refused.status).toBe(403);
      expect(await refused.json()).toEqual({ error: "DM_UNAVAILABLE" });

      await setPolicy(trader, "nobody");
      expect(await availability(stranger, trader)).toBe("denied");
      expect(await availability(friend, trader)).toBe("denied");
      expect((await social("/dm/open", "POST", { peer: trader.userId }, friend.token)).status).toBe(
        403,
      );

      // 策略只管别人找我：我照样能找别人
      expect(await availability(trader, stranger)).toBe("request");
    },
    TIMEOUT_MS,
  );

  it(
    "收紧不影响已接受的会话：nobody 之后旧会话 availability 仍可达、照常 open、照常收发",
    async () => {
      const trader = await dmUser();
      const friend = await dmUser();
      await follow(trader, friend);
      const { conversationId } = await openDm(friend, trader);
      const before = await connectConversation(friend, conversationId);
      expect((await sendText(before.socket, "gm")).ok).toBe(true);
      before.socket.close();

      await setPolicy(trader, "nobody");
      // 已接受的旧会话：availability 仍可达（个人页 Message 照常显示）
      expect(await availability(friend, trader)).toBe("direct");
      const reopened = await openDm(friend, trader);
      expect(reopened).toMatchObject({ conversationId, mode: "direct" });
      const after = await connectConversation(friend, conversationId);
      expect((await sendText(after.socket, "still here")).ok).toBe(true);
      // inboxEntryOf 只等到行存在；预览要等这条新消息的投影追上
      await vi.waitFor(
        async () => expect((await inboxEntryOf(trader, conversationId)).preview).toBe("still here"),
        SETTLE_WAIT,
      );
      after.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "收紧挡住还没发言的请求；已发出的那条请求仍可查看（不能再发）",
    async () => {
      const trader = await dmUser();
      const silent = await dmUser({ established: true });
      const spoke = await dmUser({ established: true });
      await openDm(silent, trader);
      const sent = await openDm(spoke, trader);
      const conv = await connectConversation(spoke, sent.conversationId);
      await sendText(conv.socket, "one shot");
      conv.socket.close();

      await setPolicy(trader, "nobody");
      expect((await social("/dm/open", "POST", { peer: trader.userId }, silent.token)).status).toBe(
        403,
      );
      expect(await openDm(spoke, trader)).toMatchObject({
        conversationId: sent.conversationId,
        mode: "request",
      });
    },
    TIMEOUT_MS,
  );

  it(
    "收紧后：已接受的旧会话可达，被接受前的请求与新陌生人 denied；屏蔽立即 denied（不区分原因）",
    async () => {
      const trader = await dmUser();
      const accepted = await dmUser({ established: true });
      const pending = await dmUser({ established: true });
      const fresh = await dmUser();
      // accepted：陌生人发请求、trader 接受
      const acceptedConv = await openDm(accepted, trader);
      const convA = await connectConversation(accepted, acceptedConv.conversationId);
      await sendText(convA.socket, "gm");
      convA.socket.close();
      const convT = await connectConversation(trader, acceptedConv.conversationId);
      expect((await convT.socket.rpc("acceptRequest", {})).ok).toBe(true);
      convT.socket.close();
      // pending：发了请求，trader 还没接受
      const pendingConv = await openDm(pending, trader);
      const convP = await connectConversation(pending, pendingConv.conversationId);
      await sendText(convP.socket, "one shot");
      convP.socket.close();

      await setPolicy(trader, "following");
      expect(await availability(accepted, trader)).toBe("direct");
      expect(await availability(pending, trader)).toBe("denied");
      expect(await availability(fresh, trader)).toBe("denied");
      // 收件人这边对陌生人也照常可达（对方策略 everyone）
      expect(await availability(trader, accepted)).toBe("direct");

      await block(trader, accepted);
      expect(await availability(accepted, trader)).toBe("denied");
      expect(
        (await social("/dm/open", "POST", { peer: trader.userId }, accepted.token)).status,
      ).toBe(403);
    },
    TIMEOUT_MS,
  );
});
