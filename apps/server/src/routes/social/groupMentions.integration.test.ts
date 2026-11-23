/// <reference types="@cloudflare/vitest-pool-workers/types" />
/**
 * 群 @提及与推送（SIGLA-2293，ADR-0281 §3 §6，PRD §F）在真 workerd 里的端到端：
 * A 在群里 @B → 群 DO 经提及 outbox 送到 B 的收件箱 DO → B 的收件箱 WS 收到带提及的群条目、收件箱 outbox 里有推送意图；
 * 到点经同一个 Worker 的消费入口发 Expo（只断言发给 Expo 的请求）。屏蔽、通知级别、限时静音、已读、`@全体` 的口径各一例。
 */
import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GroupInboxEntryView, GroupMentionEntity } from "@sigla/social/server";

import type { Env } from "../../bindings";
import {
  consumeNotificationBatch,
  notificationDatabase,
} from "../notifications/testing/pushTestKit";
import { app, resetUsers, runtime } from "../users/testing/pairingTestKit";
import {
  block,
  connectInbox,
  resetSocial,
  type DmUser,
  type InboxFrameShape,
} from "./testing/dmTestKit";
import {
  connectGroup,
  createGroup,
  flushGroupProjections,
  groupUser,
  joinGroup,
  resetGroups,
  sendGroupText,
  setGroupMemberRole,
} from "./testing/groupTestKit";
import { holdSocialLane, pendingSocialPushes, takeSocialPushes } from "./testing/socialPushKit";

const TIMEOUT_MS = 30_000;

const pushRuntime: Env = {
  ...runtime,
  NOTIFICATIONS_ENABLED: "true",
  NOTIFICATIONS_NETWORK: "testnet",
  NOTIFICATIONS_ORIGIN: "http://localhost:8787",
  EXPO_ACCESS_TOKEN: "test-expo-access",
};

interface GroupFrameShape extends InboxFrameShape {
  groups?: readonly { groupId: string; entry: GroupInboxEntryView | null }[];
}

let expo: Record<string, unknown>[] = [];

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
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

async function subscribe(user: DmUser, kind: "group_mention" | "group_reply") {
  const response = await app.request(
    "/api/notifications/v1/subscriptions",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${user.token}` },
      body: JSON.stringify({
        installationId: crypto.randomUUID(),
        token: `ExpoPushToken[${crypto.randomUUID()}]`,
        locale: "en-US",
        platform: "ios",
        kind,
      }),
    },
    pushRuntime,
  );
  expect(response.status).toBe(201);
}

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

function mentionOf(user: DmUser, body: string): GroupMentionEntity[] {
  const start = body.indexOf(`@${user.username}`);
  return [{ kind: "user", start, end: start + user.username.length + 1, userId: user.userId }];
}

/** A 建群、B 加入；A 连上分片。 */
async function groupPair() {
  const a = await groupUser();
  const b = await groupUser();
  const { groupId, defaultChannelId } = await createGroup(a, "BTC desk");
  expect((await joinGroup(b, groupId)).status).toBe(200);
  await flushGroupProjections(groupId);
  const { socket } = await connectGroup(a, groupId);
  return { a, b, groupId, channelId: defaultChannelId, socket };
}

async function inboxEntry(user: DmUser, groupId: string): Promise<GroupInboxEntryView> {
  const entries = await env.SOCIAL_INBOX.getByName(user.userId).groupEntries();
  const entry = entries.find((candidate) => candidate.groupId === groupId);
  if (entry === undefined) throw new Error("group entry missing");
  return entry;
}

describe("群 @提及 → 收件箱帧与推送意图", () => {
  it(
    "A @B：B 的收件箱 WS 收到带提及的群条目；队列里有 group_mention 意图，到点发 Expo 直达那条消息",
    async () => {
      const { a, b, groupId, channelId, socket } = await groupPair();
      await subscribe(b, "group_mention");
      const inbox = await connectInbox(b);
      const body = `hey @${b.username} look`;
      const sent = await sendGroupText(
        socket,
        channelId,
        body,
        undefined,
        undefined,
        mentionOf(b, body),
      );
      expect(sent.ok).toBe(true);
      // 发出的消息自己带着提及区间（壳按它高亮）。
      expect(
        (sent as { result?: { message?: { mentions?: unknown } } }).result?.message?.mentions,
      ).toEqual(mentionOf(b, body));
      await flushGroupProjections(groupId);

      const delta = await inbox.socket.next<GroupFrameShape>(
        (frame) =>
          frame.type === "sigla_inbox_delta" &&
          ((frame as GroupFrameShape).groups?.[0]?.entry?.mentions.length ?? 0) > 0,
      );
      expect(delta.groups?.[0]?.entry?.mentions).toEqual([
        {
          channelId,
          seq: 1,
          messageId: expect.any(String),
          senderId: a.userId,
          kind: "mention",
          preview: body,
          at: expect.any(String),
        },
      ]);
      inbox.socket.close();

      expect(await pendingSocialPushes()).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({ kind: "group_mention", userId: b.userId, groupId }),
          delaySeconds: 10,
        }),
      ]);
      // 角标：mentions 档计 @ 数。
      expect(await env.SOCIAL_INBOX.getByName(b.userId).badgeCount()).toBe(1);

      const sentToExpo = await drainQueue();
      expect(sentToExpo).toEqual([
        expect.objectContaining({
          title: "BTC desk",
          body: `@${a.username} mentioned you: ${body}`,
          threadId: groupId,
          badge: 1,
          sound: "default",
          data: expect.objectContaining({ kind: "group_mention", groupId, channelId, seq: 1 }),
        }),
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "回复等同一次提及：被回复者收到 group_reply；回复自己不算",
    async () => {
      const { a, b, groupId, channelId, socket } = await groupPair();
      await subscribe(b, "group_reply");
      const { socket: bSocket } = await connectGroup(b, groupId);
      expect((await sendGroupText(bSocket, channelId, "gm")).ok).toBe(true);
      expect((await sendGroupText(socket, channelId, "gm back", undefined, 1)).ok).toBe(true);
      // b 回复自己那条：不进自己的收件箱。
      expect((await sendGroupText(bSocket, channelId, "me again", undefined, 1)).ok).toBe(true);
      await flushGroupProjections(groupId);

      const entry = await inboxEntry(b, groupId);
      expect(entry.mentions).toMatchObject([{ seq: 2, kind: "reply", senderId: a.userId }]);
      // b 自己发了第 3 条，游标随它的已读走；这里只看推送。
      const sentToExpo = await drainQueue();
      expect(sentToExpo).toEqual([
        expect.objectContaining({
          body: `@${a.username} replied: gm back`,
          data: expect.objectContaining({ kind: "group_reply", seq: 2 }),
        }),
      ]);
    },
    TIMEOUT_MS,
  );

  it(
    "B 屏蔽了 A：A 的 @ 不进 B 的收件箱、不计数、不排推送",
    async () => {
      const { a, b, groupId, channelId, socket } = await groupPair();
      await block(b, a);
      const inbox = await connectInbox(b);
      const body = `@${b.username} hi`;
      expect(
        (await sendGroupText(socket, channelId, body, undefined, undefined, mentionOf(b, body))).ok,
      ).toBe(true);
      await flushGroupProjections(groupId);

      expect((await inboxEntry(b, groupId)).mentions).toEqual([]);
      expect(await pendingSocialPushes()).toEqual([]);
      expect(await env.SOCIAL_INBOX.getByName(b.userId).badgeCount()).toBe(0);
      // 收件箱 WS 上也没有任何带提及的帧。
      expect(
        inbox.socket.frames.some((frame) =>
          ((frame as GroupFrameShape).groups ?? []).some(
            (group) => (group.entry?.mentions.length ?? 0) > 0,
          ),
        ),
      ).toBe(false);
      inbox.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("通知级别与限时静音影响角标与推送", () => {
  it(
    "none：@ 照常计在条目里但不推、不进角标；切回 mentions 后新的 @ 才推",
    async () => {
      const { b, groupId, channelId, socket } = await groupPair();
      await subscribe(b, "group_mention");
      const inbox = await connectInbox(b);
      expect((await inbox.socket.inboxRpc("groupNotify", { groupId, notify: "none" })).ok).toBe(
        true,
      );
      const first = `@${b.username} one`;
      await sendGroupText(socket, channelId, first, undefined, undefined, mentionOf(b, first));
      await flushGroupProjections(groupId);
      expect((await inboxEntry(b, groupId)).mentions).toHaveLength(1);
      expect(await pendingSocialPushes()).toEqual([]);
      expect(await env.SOCIAL_INBOX.getByName(b.userId).badgeCount()).toBe(0);

      expect((await inbox.socket.inboxRpc("groupNotify", { groupId, notify: "mentions" })).ok).toBe(
        true,
      );
      const second = `@${b.username} two`;
      await sendGroupText(socket, channelId, second, undefined, undefined, mentionOf(b, second));
      await flushGroupProjections(groupId);
      expect(await pendingSocialPushes()).toHaveLength(1);
      expect(await env.SOCIAL_INBOX.getByName(b.userId).badgeCount()).toBe(2);
      inbox.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "限时静音 1 小时：期间不推、不进角标；取消静音恢复。到点前读过的提及取消推送",
    async () => {
      const { b, groupId, channelId, socket } = await groupPair();
      await subscribe(b, "group_mention");
      const inbox = await connectInbox(b);
      const muted = await inbox.socket.inboxRpc("muteGroup", { groupId, duration: "1h" });
      expect(muted.ok).toBe(true);
      expect((await inboxEntry(b, groupId)).mutedUntil).not.toBeNull();
      const first = `@${b.username} one`;
      await sendGroupText(socket, channelId, first, undefined, undefined, mentionOf(b, first));
      await flushGroupProjections(groupId);
      expect(await pendingSocialPushes()).toEqual([]);
      expect(await env.SOCIAL_INBOX.getByName(b.userId).badgeCount()).toBe(0);

      expect((await inbox.socket.inboxRpc("muteGroup", { groupId, duration: null })).ok).toBe(true);
      expect(await env.SOCIAL_INBOX.getByName(b.userId).badgeCount()).toBe(1);
      const second = `@${b.username} two`;
      await sendGroupText(socket, channelId, second, undefined, undefined, mentionOf(b, second));
      await flushGroupProjections(groupId);
      expect(await pendingSocialPushes()).toHaveLength(1);
      // 到点前在别的设备读到了第 2 条：推送取消，@ 数清零。
      expect(
        (await inbox.socket.inboxRpc("markGroupRead", { groupId, channelId, seq: 2 })).ok,
      ).toBe(true);
      expect((await inboxEntry(b, groupId)).mentions).toEqual([]);
      expect(await drainQueue()).toEqual([]);
      inbox.socket.close();
    },
    TIMEOUT_MS,
  );
});

describe("@全体：只有 admin 及以上，只高亮不推送", () => {
  it(
    "成员发 @全体 被拒；owner 发出后不进任何人的收件箱、不排推送",
    async () => {
      const { a, b, groupId, channelId, socket } = await groupPair();
      await subscribe(b, "group_mention");
      const { socket: bSocket } = await connectGroup(b, groupId);
      const all: GroupMentionEntity[] = [{ kind: "all", start: 0, end: 4 }];
      const denied = await sendGroupText(bSocket, channelId, "@all hi", undefined, undefined, all);
      expect(denied).toMatchObject({ ok: false, error: "MENTION_ALL_FORBIDDEN" });
      await setGroupMemberRole(groupId, b.userId, "moderator");
      expect(
        await sendGroupText(bSocket, channelId, "@all hi", undefined, undefined, all),
      ).toMatchObject({ ok: false, error: "MENTION_ALL_FORBIDDEN" });

      const sent = await sendGroupText(socket, channelId, "@all hi", undefined, undefined, all);
      expect(sent.ok).toBe(true);
      await flushGroupProjections(groupId);
      expect((await inboxEntry(b, groupId)).mentions).toEqual([]);
      expect(await pendingSocialPushes()).toEqual([]);
      void a;
    },
    TIMEOUT_MS,
  );

  it(
    "提及非成员 / 形状不对：非成员的区间被丢掉，越界区间整条拒",
    async () => {
      const { groupId, channelId, socket } = await groupPair();
      const outsider = await groupUser();
      const body = `@${outsider.username} hi`;
      const sent = await sendGroupText(
        socket,
        channelId,
        body,
        undefined,
        undefined,
        mentionOf(outsider, body),
      );
      expect(
        (sent as { result?: { message?: { mentions?: unknown } } }).result?.message?.mentions,
      ).toEqual([]);
      const bad = await sendGroupText(socket, channelId, "hi", undefined, undefined, [
        { kind: "user", start: 0, end: 40, userId: outsider.userId },
      ]);
      expect(bad).toMatchObject({ ok: false, error: "BAD_REQUEST" });
      await flushGroupProjections(groupId);
      expect(await pendingSocialPushes()).toEqual([]);
    },
    TIMEOUT_MS,
  );
});
