/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 请求防垃圾（SIGLA-2138，ADR-0252 §3 / §4）：切入点 1——真 workerd，两条真实 users 会话经 Worker 入口调
// availability / open、连会话 WS 与收件箱 WS；门槛 / 日额度 / 待处理上限 / 垃圾格都只从错误码与帧上断言。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  DM_PENDING_REQUEST_CAP,
  type ConversationInboxUpdate,
  type InboxEntryView,
} from "@sigla/social/server";

import { resetUsers, SETTLE_WAIT } from "../users/testing/pairingTestKit";
import type { SocialInbox } from "./SocialInbox";
import {
  backdateUsername,
  clientUlid,
  connectConversation,
  connectInbox,
  dmUser,
  markTraded,
  openDm,
  resetSocial,
  sendText,
  social,
  type DmUser,
} from "./testing/dmTestKit";

const TIMEOUT_MS = 30_000;
const DAY_MS = 86_400_000;

async function openResult(sender: DmUser, peer: DmUser) {
  const response = await social("/dm/open", "POST", { peer: peer.userId }, sender.token);
  return { status: response.status, body: await response.json<Record<string, unknown>>() };
}

/** 收件箱里这条会话的行（投递经 outbox alarm，异步）。 */
async function inboxEntryOf(user: DmUser, conversationId: string): Promise<InboxEntryView> {
  let entry: InboxEntryView | undefined;
  await vi.waitFor(async () => {
    const inbox = await connectInbox(user);
    inbox.socket.close();
    entry = inbox.sync.entries.find((row) => row.conversationId === conversationId);
    expect(entry).toBeDefined();
  }, SETTLE_WAIT);
  return entry as InboxEntryView;
}

/** 给某个用户塞 `count` 条未处置的「针对人」的举报（举报写入面归 SIGLA-2147，这里直接摆数据）。 */
async function reportUser(targetUserId: string, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await env.SOCIAL_DB.prepare(
      `INSERT INTO content_reports
(report_id, reporter_id, target_kind, target_user_id, reason, status, created_at)
VALUES (?, ?, 'user', ?, 'spam', 'open', ?)`,
    )
      .bind(clientUlid(), `reporter-${index}`, targetUserId, new Date().toISOString())
      .run();
  }
}

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
});

describe("发请求门槛", () => {
  it(
    "新用户名且没成交 → 403 DM_REQUEST_GATE；成交过放行；用户名满 24 小时也放行",
    async () => {
      const fresh = await dmUser();
      const traded = await dmUser();
      const aged = await dmUser();
      const trader = await dmUser();

      expect(await openResult(fresh, trader)).toEqual({
        status: 403,
        body: { error: "DM_REQUEST_GATE" },
      });

      markTraded(traded);
      expect(await openResult(traded, trader)).toMatchObject({
        status: 200,
        body: { mode: "request" },
      });

      await backdateUsername(aged, DAY_MS + 1);
      expect(await openResult(aged, trader)).toMatchObject({
        status: 200,
        body: { mode: "request" },
      });
    },
    TIMEOUT_MS,
  );

  it(
    "门槛只管新请求：已有会话照常 open，不因门槛再被拒",
    async () => {
      const sender = await dmUser({ established: true });
      const trader = await dmUser();
      const opened = await openDm(sender, trader);
      expect((await openResult(sender, trader)).body).toMatchObject({
        conversationId: opened.conversationId,
        mode: "request",
      });
    },
    TIMEOUT_MS,
  );

  it(
    "门槛不泄露对方策略：被策略拒绝仍是 403 DM_UNAVAILABLE（不是门槛码）",
    async () => {
      const fresh = await dmUser();
      const trader = await dmUser();
      expect(
        (await social("/settings", "PATCH", { dmPolicy: "nobody" }, trader.token)).status,
      ).toBe(200);
      expect(await openResult(fresh, trader)).toEqual({
        status: 403,
        body: { error: "DM_UNAVAILABLE" },
      });
    },
    TIMEOUT_MS,
  );
});

describe("请求日额度", () => {
  it(
    "注册 7 天内每天 5 个：第 6 个新请求 429 DM_REQUEST_LIMIT，已有会话不受影响",
    async () => {
      const sender = await dmUser();
      markTraded(sender);
      const recipients = await Promise.all(Array.from({ length: 6 }, () => dmUser()));
      const opened: string[] = [];
      for (const recipient of recipients.slice(0, 5)) {
        const result = await openResult(sender, recipient);
        expect(result.status).toBe(200);
        opened.push(String(result.body["conversationId"]));
      }
      const blocked = recipients[5];
      if (blocked === undefined) throw new Error("missing recipient");
      expect(await openResult(sender, blocked)).toEqual({
        status: 429,
        body: { error: "DM_REQUEST_LIMIT" },
      });
      // 额度用尽不影响已有会话的 open。
      const first = recipients[0];
      if (first === undefined) throw new Error("missing recipient");
      expect(await openResult(sender, first)).toMatchObject({
        status: 200,
        body: { conversationId: opened[0] },
      });
    },
    TIMEOUT_MS,
  );
});

describe("垃圾格", () => {
  it(
    "新账户的请求进 spam（new_account）；老账户的正常请求进 requests",
    async () => {
      const newcomer = await dmUser();
      markTraded(newcomer);
      const veteran = await dmUser({ established: true });
      const trader = await dmUser();

      const fresh = await openDm(newcomer, trader);
      const convFresh = await connectConversation(newcomer, fresh.conversationId);
      expect((await sendText(convFresh.socket, "hey")).ok).toBe(true);
      convFresh.socket.close();
      expect(await inboxEntryOf(trader, fresh.conversationId)).toMatchObject({
        folder: "spam",
        requestSignal: "new_account",
      });

      const normal = await openDm(veteran, trader);
      const convNormal = await connectConversation(veteran, normal.conversationId);
      expect((await sendText(convNormal.socket, "hi, saw your BTC call")).ok).toBe(true);
      convNormal.socket.close();
      expect(await inboxEntryOf(trader, normal.conversationId)).toMatchObject({
        folder: "requests",
        requestSignal: null,
      });
    },
    TIMEOUT_MS,
  );

  it(
    "请求里带链接 → spam（link），即使账户是老账户",
    async () => {
      const veteran = await dmUser({ established: true });
      const trader = await dmUser();
      const opened = await openDm(veteran, trader);
      const conv = await connectConversation(veteran, opened.conversationId);
      expect((await sendText(conv.socket, "my edge is https://t.me/signals")).ok).toBe(true);
      conv.socket.close();
      expect(await inboxEntryOf(trader, opened.conversationId)).toMatchObject({
        folder: "spam",
        requestSignal: "link",
      });
    },
    TIMEOUT_MS,
  );

  it(
    "被多人举报的发送者 → spam（reported）",
    async () => {
      const veteran = await dmUser({ established: true });
      const trader = await dmUser();
      await reportUser(veteran.userId, 3);
      const opened = await openDm(veteran, trader);
      const conv = await connectConversation(veteran, opened.conversationId);
      expect((await sendText(conv.socket, "gm")).ok).toBe(true);
      conv.socket.close();
      expect(await inboxEntryOf(trader, opened.conversationId)).toMatchObject({
        folder: "spam",
        requestSignal: "reported",
      });
    },
    TIMEOUT_MS,
  );

  it(
    "接受后离开垃圾格：行回到 primary，信号清空",
    async () => {
      const newcomer = await dmUser();
      markTraded(newcomer);
      const trader = await dmUser();
      const opened = await openDm(newcomer, trader);
      const conv = await connectConversation(newcomer, opened.conversationId);
      await sendText(conv.socket, "hey");
      const convTrader = await connectConversation(trader, opened.conversationId);
      expect((await convTrader.socket.rpc("acceptRequest", {})).ok).toBe(true);
      conv.socket.close();
      convTrader.socket.close();
      await vi.waitFor(
        async () =>
          expect(await inboxEntryOf(trader, opened.conversationId)).toMatchObject({
            folder: "primary",
            requestSignal: null,
          }),
        SETTLE_WAIT,
      );
    },
    TIMEOUT_MS,
  );
});

describe("待处理上限", () => {
  it(
    "收件人已有 500 条待处理：新请求把最旧的一条折进垃圾格（不丢行）",
    async () => {
      const veteran = await dmUser({ established: true });
      const trader = await dmUser();
      const inboxStub = env.SOCIAL_INBOX.getByName(trader.userId);
      const seededAt = new Date(Date.now()).toISOString();
      await runInDurableObject(inboxStub, (instance: SocialInbox) => {
        for (let index = 0; index < DM_PENDING_REQUEST_CAP; index += 1) {
          const update: ConversationInboxUpdate = {
            // 合法的会话 id（`^dm_[a-z2-7]+$`，SIG-131 起入 outbox 前过 schema）：下标转成 a–f 字母串。
            conversationId: `dm_seed${[...index.toString(6)].map((digit) => "abcdef"[Number(digit)]).join("")}`,
            kind: "dm",
            peerId: `peer-${index}`,
            version: 1,
            lastSeq: 1,
            lastMessageId: clientUlid(),
            lastSenderId: `peer-${index}`,
            preview: "hi",
            lastMessageAt: new Date(Date.parse(seededAt) + index).toISOString(),
            lastMessageUnsent: false,
            readSeq: 0,
            unreadCount: 1,
            folder: "requests",
            requestSignal: null,
          };
          instance.applyConversationUpdate(update);
        }
      });

      const opened = await openDm(veteran, trader);
      const conv = await connectConversation(veteran, opened.conversationId);
      expect((await sendText(conv.socket, "one more")).ok).toBe(true);
      conv.socket.close();

      await vi.waitFor(async () => {
        const entries = await inboxStub.entries();
        expect(entries.filter((entry) => entry.folder === "requests")).toHaveLength(
          DM_PENDING_REQUEST_CAP,
        );
        expect(entries.find((entry) => entry.conversationId === "dm_seeda")?.folder).toBe("spam");
        expect(
          entries.find((entry) => entry.conversationId === opened.conversationId)?.folder,
        ).toBe("requests");
      }, SETTLE_WAIT);
    },
    TIMEOUT_MS,
  );
});
