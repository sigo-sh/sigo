/// <reference types="@cloudflare/vitest-pool-workers/types" />
// 私信推送（SIGLA-2143，ADR-0252 §9）：切入点 1——真 workerd，两条真实 users 会话经 Worker 入口开通 dm 推送、
// 连会话 WS 发消息 / 读消息；Queue 消息经同一个 Worker 的 queue 消费入口跑，只断言发给 Expo 的请求（用户可观察的推送）。
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../../bindings";
import {
  consumeNotificationBatch,
  notificationDatabase,
} from "../notifications/testing/pushTestKit";
import { app, resetUsers, runtime, SETTLE_WAIT } from "../users/testing/pairingTestKit";
import {
  block,
  connectConversation,
  connectInbox,
  dmUser,
  follow,
  markTraded,
  openDm,
  resetSocial,
  sendText,
  social,
  type DmUser,
} from "./testing/dmTestKit";
import { holdSocialLane, pendingSocialPushes, takeSocialPushes } from "./testing/socialPushKit";

const TIMEOUT_MS = 30_000;

/** 推送栈开着的运行时（DM 摆设默认关推送）。 */
const pushRuntime: Env = {
  ...runtime,
  NOTIFICATIONS_ENABLED: "true",
  NOTIFICATIONS_NETWORK: "testnet",
  NOTIFICATIONS_ORIGIN: "http://localhost:8787",
  EXPO_ACCESS_TOKEN: "test-expo-access",
};

/** 发给 Expo 的请求体。 */
let expo: Record<string, unknown>[] = [];

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await applyD1Migrations(env.NOTIFICATION_DB, env.NOTIFICATION_TEST_MIGRATIONS);
  const db = notificationDatabase(pushRuntime);
  await db.batch(
    ["push_delivery_tickets", "push_deliveries", "push_subscriptions", "push_devices"].map(
      (table) => db.prepare(`DELETE FROM ${table}`),
    ),
  );
  expo = [];
  await takeSocialPushes();
  holdSocialLane();
  // HL 替身之上再接 Expo：只拦 exp.host，其余照旧走替身。
  const hl = vi.mocked(globalThis.fetch).getMockImplementation();
  vi.mocked(globalThis.fetch).mockImplementation((input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith("https://exp.host/")) {
      expo.push(JSON.parse(init?.body as string) as Record<string, unknown>);
      return Promise.resolve(Response.json({ data: { status: "ok", id: `t${expo.length}` } }));
    }
    if (!hl) throw new Error("no HL stub");
    return hl(input, init);
  });
});

/** 在这台「手机」上用该用户的会话开通一种推送。 */
async function subscribe(user: DmUser, kind: "dm" | "dm_request", platform = "ios") {
  const response = await app.request(
    "/api/notifications/v1/subscriptions",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${user.token}` },
      body: JSON.stringify({
        installationId: crypto.randomUUID(),
        token: `ExpoPushToken[${crypto.randomUUID()}]`,
        locale: "en-US",
        platform,
        kind,
      }),
    },
    pushRuntime,
  );
  expect(response.status).toBe(201);
}

/** 把收件箱 outbox 里排着的推送取走、喂给 Worker 的 queue 消费入口（模拟到点投出），返回之后 Expo 收到的请求。 */
async function drainQueue(): Promise<Record<string, unknown>[]> {
  const before = expo.length;
  const batch = await takeSocialPushes();
  await consumeNotificationBatch(
    {
      queue: "sigla-push-social-local",
      messages: batch.map(({ envelope }, index) => ({
        id: `m${index}`,
        timestamp: new Date(),
        attempts: 1,
        body: envelope,
        ack: () => undefined,
        retry: () => undefined,
      })),
      ackAll: () => undefined,
      retryAll: () => undefined,
    } as unknown as MessageBatch<unknown>,
    pushRuntime,
  );
  return expo.slice(before);
}

async function waitForQueued(kind: string) {
  await vi.waitFor(async () => {
    expect(
      (await pendingSocialPushes()).some(({ body }) => (body as { kind?: string }).kind === kind),
    ).toBe(true);
  }, SETTLE_WAIT);
}

/** 收件人已关注发送者 → direct；sender 连上会话。 */
async function directPair() {
  const sender = await dmUser({ established: true });
  const recipient = await dmUser({ established: true });
  await follow(recipient, sender);
  const { conversationId } = await openDm(sender, recipient);
  return { sender, recipient, conversationId };
}

describe("新私信推送：名字 + 预览、延迟、每会话一条", () => {
  it(
    "对方发来一条：约 10 秒后推送标题 = 展示名、正文 = 预览、出声、每会话折叠、角标 = 未读",
    async () => {
      const { sender, recipient, conversationId } = await directPair();
      await subscribe(recipient, "dm");
      const conversation = await connectConversation(sender, conversationId);
      expect((await sendText(conversation.socket, "long BTC here")).ok).toBe(true);
      await waitForQueued("dm");
      expect(
        (await pendingSocialPushes()).find(({ body }) => (body as { kind: string }).kind === "dm")
          ?.delaySeconds,
      ).toBe(10);

      const [push, ...rest] = await drainQueue();
      expect(rest).toHaveLength(0);
      expect(push).toMatchObject({
        title: `@${sender.username}`,
        body: "long BTC here",
        sound: "default",
        badge: 1,
        collapseId: conversationId,
        tag: conversationId,
        threadId: conversationId,
        channelId: "dm",
        data: { v: 1, kind: "dm", u: recipient.userId, conversationId, peer: sender.userId },
      });
      // data 只带路由用的不透明 ID：正文不进 data。
      expect(JSON.stringify(push?.["data"])).not.toContain("BTC");
    },
    TIMEOUT_MS,
  );

  it(
    "10 秒内连发三条：只排一条，到点推当时最新的那条（取最新预览、角标按全部未读）",
    async () => {
      const { sender, recipient, conversationId } = await directPair();
      await subscribe(recipient, "dm");
      const conversation = await connectConversation(sender, conversationId);
      for (const body of ["one", "two", "three"])
        expect((await sendText(conversation.socket, body)).ok).toBe(true);
      await vi.waitFor(async () => {
        const inbox = await connectInbox(recipient);
        inbox.socket.close();
        expect(
          inbox.sync.entries.find((row) => row.conversationId === conversationId)?.lastSeq,
        ).toBe(3);
      }, SETTLE_WAIT);
      expect(
        (await pendingSocialPushes()).filter(
          ({ body }) => (body as { kind: string }).kind === "dm",
        ),
      ).toHaveLength(1);
      const pushes = await drainQueue();
      expect(pushes).toHaveLength(1);
      expect(pushes[0]).toMatchObject({ body: "three", badge: 3 });
    },
    TIMEOUT_MS,
  );

  it(
    "关了预览：标题仍是名字，正文换成「New message」",
    async () => {
      const { sender, recipient, conversationId } = await directPair();
      await subscribe(recipient, "dm");
      expect(
        (await social("/settings", "PATCH", { dmPushPreview: false }, recipient.token)).status,
      ).toBe(200);
      const conversation = await connectConversation(sender, conversationId);
      expect((await sendText(conversation.socket, "secret plan")).ok).toBe(true);
      await waitForQueued("dm");
      const [push] = await drainQueue();
      expect(push).toMatchObject({ title: `@${sender.username}`, body: "New message" });
      expect(JSON.stringify(push)).not.toContain("secret plan");
    },
    TIMEOUT_MS,
  );

  it(
    "没开 dm 推送的用户：什么都不发",
    async () => {
      const { sender, conversationId } = await directPair();
      const conversation = await connectConversation(sender, conversationId);
      expect((await sendText(conversation.socket, "hi")).ok).toBe(true);
      await waitForQueued("dm");
      expect(await drainQueue()).toHaveLength(0);
    },
    TIMEOUT_MS,
  );
});

describe("取消：延迟期内读过、静音、屏蔽", () => {
  it(
    "延迟期内在另一台设备（web）读过：推送取消",
    async () => {
      const { sender, recipient, conversationId } = await directPair();
      await subscribe(recipient, "dm");
      const conversation = await connectConversation(sender, conversationId);
      const sent = await sendText(conversation.socket, "hello");
      expect(sent.ok).toBe(true);
      await waitForQueued("dm");
      const reader = await connectConversation(recipient, conversationId);
      expect((await reader.socket.rpc("markRead", { seq: 1 })).ok).toBe(true);
      await vi.waitFor(async () => {
        const inbox = await connectInbox(recipient);
        inbox.socket.close();
        expect(
          inbox.sync.entries.find((row) => row.conversationId === conversationId)?.readSeq,
        ).toBe(1);
      }, SETTLE_WAIT);
      const pushes = await drainQueue();
      expect(pushes.filter((push) => push["title"] !== undefined)).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    "静音的会话：新消息不推",
    async () => {
      const { sender, recipient, conversationId } = await directPair();
      await subscribe(recipient, "dm");
      const conversation = await connectConversation(sender, conversationId);
      expect((await sendText(conversation.socket, "first")).ok).toBe(true);
      await waitForQueued("dm");
      await drainQueue();
      const inbox = await connectInbox(recipient);
      expect(
        (await inbox.socket.inboxRpc("mute", { conversationId, duration: "forever" })).ok,
      ).toBe(true);
      expect((await sendText(conversation.socket, "second")).ok).toBe(true);
      await vi.waitFor(async () => {
        const fresh = await connectInbox(recipient);
        fresh.socket.close();
        expect(
          fresh.sync.entries.find((row) => row.conversationId === conversationId)?.lastSeq,
        ).toBe(2);
      }, SETTLE_WAIT);
      expect(await drainQueue()).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    "排上之后才静音：到点回查取消",
    async () => {
      const { sender, recipient, conversationId } = await directPair();
      await subscribe(recipient, "dm");
      const conversation = await connectConversation(sender, conversationId);
      expect((await sendText(conversation.socket, "first")).ok).toBe(true);
      await waitForQueued("dm");
      const inbox = await connectInbox(recipient);
      expect((await inbox.socket.inboxRpc("mute", { conversationId, duration: "1h" })).ok).toBe(
        true,
      );
      expect(await drainQueue()).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    "排上之后被屏蔽：到点回查取消",
    async () => {
      const { sender, recipient, conversationId } = await directPair();
      await subscribe(recipient, "dm");
      const conversation = await connectConversation(sender, conversationId);
      expect((await sendText(conversation.socket, "first")).ok).toBe(true);
      await waitForQueued("dm");
      await block(recipient, sender);
      await vi.waitFor(async () => {
        const fresh = await connectInbox(recipient);
        fresh.socket.close();
        expect(
          fresh.sync.entries.find((row) => row.conversationId === conversationId)?.hiddenAt,
        ).not.toBeNull();
      }, SETTLE_WAIT);
      expect(await drainQueue()).toHaveLength(0);
    },
    TIMEOUT_MS,
  );
});

describe("消息请求推送（dm_request，默认关）", () => {
  async function requestPair() {
    const sender = await dmUser({ established: true });
    markTraded(sender);
    const recipient = await dmUser({ established: true });
    const { conversationId, mode } = await openDm(sender, recipient);
    expect(mode).toBe("request");
    return { sender, recipient, conversationId };
  }

  it(
    "只开了 dm：陌生人的请求不推",
    async () => {
      const { sender, recipient, conversationId } = await requestPair();
      await subscribe(recipient, "dm");
      const conversation = await connectConversation(sender, conversationId);
      expect((await sendText(conversation.socket, "hey")).ok).toBe(true);
      await waitForQueued("dm_request");
      expect(await drainQueue()).toHaveLength(0);
    },
    TIMEOUT_MS,
  );

  it(
    "开了 dm_request：被动打扰、不出声、不带陌生人正文",
    async () => {
      const { sender, recipient, conversationId } = await requestPair();
      await subscribe(recipient, "dm_request");
      const conversation = await connectConversation(sender, conversationId);
      expect((await sendText(conversation.socket, "free airdrop link")).ok).toBe(true);
      await waitForQueued("dm_request");
      const [push] = await drainQueue();
      expect(push).toMatchObject({
        title: `@${sender.username}`,
        body: "Sent you a message request",
        sound: null,
        interruptionLevel: "passive",
        channelId: "dm_request",
        data: { kind: "dm_request", conversationId },
      });
      expect(JSON.stringify(push)).not.toContain("airdrop");
      // 请求不计角标，也不借它改角标。
      expect(push).not.toHaveProperty("badge");
    },
    TIMEOUT_MS,
  );
});

describe("已读后跨设备同步", () => {
  it(
    "读过之后：iOS 设备收到 badge-only（不出通知）+ 静默撤销（带会话 ID 与角标）；Android 只收静默",
    async () => {
      const { sender, recipient, conversationId } = await directPair();
      await subscribe(recipient, "dm", "ios");
      await subscribe(recipient, "dm", "android");
      const conversation = await connectConversation(sender, conversationId);
      expect((await sendText(conversation.socket, "gm")).ok).toBe(true);
      await waitForQueued("dm");
      await drainQueue();
      const reader = await connectConversation(recipient, conversationId);
      expect((await reader.socket.rpc("markRead", { seq: 1 })).ok).toBe(true);
      await waitForQueued("dm_read");
      expect(
        (await pendingSocialPushes()).find(
          ({ body }) => (body as { kind: string }).kind === "dm_read",
        )?.delaySeconds,
      ).toBe(0);
      const sync = await drainQueue();
      const badgeOnly = sync.filter((push) => push["contentAvailable"] === undefined);
      const silent = sync.filter((push) => push["contentAvailable"] === true);
      expect(badgeOnly).toHaveLength(1);
      expect(badgeOnly[0]).toMatchObject({ badge: 0 });
      expect(badgeOnly[0]).not.toHaveProperty("title");
      expect(badgeOnly[0]).not.toHaveProperty("data");
      expect(silent).toHaveLength(2);
      for (const push of silent) {
        expect(push).not.toHaveProperty("title");
        expect(push).not.toHaveProperty("body");
        expect(push["data"]).toEqual({
          v: 1,
          kind: "dm_read",
          u: recipient.userId,
          c: [conversationId],
          badge: 0,
        });
      }
    },
    TIMEOUT_MS,
  );

  it(
    "30 秒内连读两个会话：只排一条同步，到点一起撤",
    async () => {
      const recipient = await dmUser({ established: true });
      const senders = [await dmUser({ established: true }), await dmUser({ established: true })];
      await subscribe(recipient, "dm");
      const conversationIds: string[] = [];
      for (const sender of senders) {
        await follow(recipient, sender);
        const { conversationId } = await openDm(sender, recipient);
        const conversation = await connectConversation(sender, conversationId);
        expect((await sendText(conversation.socket, "hi")).ok).toBe(true);
        conversationIds.push(conversationId);
      }
      await vi.waitFor(async () => {
        expect(
          (await pendingSocialPushes()).filter(
            ({ body }) => (body as { kind: string }).kind === "dm",
          ),
        ).toHaveLength(2);
      }, SETTLE_WAIT);
      await drainQueue();
      for (const conversationId of conversationIds) {
        const reader = await connectConversation(recipient, conversationId);
        expect((await reader.socket.rpc("markRead", { seq: 1 })).ok).toBe(true);
      }
      await vi.waitFor(async () => {
        const inbox = await connectInbox(recipient);
        inbox.socket.close();
        expect(inbox.sync.entries.every((row) => row.readSeq === 1)).toBe(true);
      }, SETTLE_WAIT);
      expect(
        (await pendingSocialPushes()).filter(
          ({ body }) => (body as { kind: string }).kind === "dm_read",
        ),
      ).toHaveLength(1);
      const silent = (await drainQueue()).filter((push) => push["contentAvailable"] === true);
      expect(silent).toHaveLength(1);
      expect(((silent[0]?.["data"] as { c: string[] }).c ?? []).sort()).toEqual(
        [...conversationIds].sort(),
      );
    },
    TIMEOUT_MS,
  );
});
