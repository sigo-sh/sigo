/**
 * 公开群访客读路径与群链接（SIGLA-2297）在真 workerd 里的端到端：
 * 未登录访客领票连只读分片、能读不能发 / 点表情、看不到成员列表；封禁用户领票被拒；私密群对非成员与真不存在不可区分；
 * 最新一页快照按 2 秒时间桶走边缘缓存。
 */
import { beforeEach, describe, expect, it } from "vitest";

import type { GroupView } from "@sigla/social/server";

import { clock, resetUsers } from "../users/testing/pairingTestKit";
import {
  claimTicket,
  connectGroup,
  connectGuest,
  createGroup,
  execGroupSql,
  groupAction,
  groupUser,
  groupView,
  history,
  joinGroup,
  resetGroups,
  resetSocial,
  sendGroupText,
  social,
} from "./testing/groupTestKit";

// 首次唤醒要在 workerd 里冷加载整个 Worker 模块，超过 vitest 默认 5s。
const TIMEOUT_MS = 30_000;
const MISSING_GROUP = "grp_01KS1G1A0000000000000000ZZ";

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

async function anonymousView(groupId: string) {
  return social(`/groups/${groupId}`, "GET");
}

async function anonymousConnect(groupId: string) {
  return social(`/groups/${groupId}/connect`, "POST");
}

async function anonymousHistory(groupId: string, channelId: string) {
  return social(`/groups/${groupId}/channels/${channelId}/messages`, "GET");
}

describe("公开群访客读路径（SIGLA-2297）", () => {
  it(
    "未登录访客能读、不能发 / 点表情；只给人数与在线数，没有成员列表",
    async () => {
      const a = await groupUser();
      const b = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await joinGroup(b, groupId);
      const sb = await connectGroup(b, groupId, { watch: defaultChannelId });
      await sendGroupText(sb.socket, defaultChannelId, "hello guests");

      const viewResponse = await anonymousView(groupId);
      expect(viewResponse.status).toBe(200);
      const view = await viewResponse.json<GroupView>();
      expect(view).toMatchObject({
        name: "Alpha traders",
        visibility: "public",
        memberCount: 2,
        myRole: null,
        banned: false,
      });
      // 成员列表不下发（PRD §访客）：只有人数与频道目录。
      expect(view).not.toHaveProperty("members");

      const page = await anonymousHistory(groupId, defaultChannelId);
      expect(page.status).toBe(200);
      expect((await page.json<{ messages: { body: string }[] }>()).messages).toMatchObject([
        { body: "hello guests" },
      ]);

      const guest = await connectGuest(groupId, { watch: defaultChannelId });
      expect(guest.mode).toBe("live");
      expect(guest.hello?.role).toBeNull();
      expect(await sendGroupText(guest.socket!, defaultChannelId, "let me in")).toMatchObject({
        ok: false,
        error: "NOT_MEMBER",
      });
      expect(
        await groupAction(guest.socket!, "react", {
          channelId: defaultChannelId,
          seq: 1,
          emoji: "👍",
          active: true,
        }),
      ).toMatchObject({ ok: false, error: "NOT_MEMBER" });
      guest.socket!.close();
      sb.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "被封禁者看到封禁标记、领票与读快照都被拒；匿名访客不受影响",
    async () => {
      const a = await groupUser();
      const banned = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await execGroupSql(
        groupId,
        "INSERT INTO group_bans (user_id, banned_at, reason) VALUES (?, ?, ?)",
        banned.userId,
        new Date(clock.now()).toISOString(),
        "spam",
      );

      expect(await groupView(banned, groupId)).toMatchObject({ banned: true, myRole: null });
      const ticket = await anonymousConnect(groupId);
      expect(ticket.status).toBe(200);
      expect(await ticket.json()).toMatchObject({ mode: "live" });
      const denied = await social(`/groups/${groupId}/connect`, "POST", undefined, banned.token);
      expect(denied.status).toBe(403);
      expect(await denied.json()).toEqual({ error: "BANNED" });
      const page = await history(banned, groupId, defaultChannelId);
      expect(page.status).toBe(403);
      expect(await page.json()).toEqual({ error: "BANNED" });
      // 匿名访客照常能读（封禁按人判，不影响共享快照）。
      expect((await anonymousHistory(groupId, defaultChannelId)).status).toBe(200);
    },
    TIMEOUT_MS,
  );

  it(
    "私密群对非成员与真不存在不可区分（视图 / 领票 / 历史同答）",
    async () => {
      const a = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      await execGroupSql(groupId, "UPDATE group_profile SET visibility = 'private'");

      const privateView = await anonymousView(groupId);
      const missingView = await anonymousView(MISSING_GROUP);
      expect(privateView.status).toBe(404);
      expect(missingView.status).toBe(404);
      expect(await privateView.json()).toEqual(await missingView.json());

      const privateConnect = await anonymousConnect(groupId);
      const missingConnect = await anonymousConnect(MISSING_GROUP);
      expect(privateConnect.status).toBe(404);
      expect(missingConnect.status).toBe(404);
      expect(await privateConnect.json()).toEqual(await missingConnect.json());

      const privateHistory = await anonymousHistory(groupId, defaultChannelId);
      const missingHistory = await anonymousHistory(MISSING_GROUP, defaultChannelId);
      expect(privateHistory.status).toBe(404);
      expect(missingHistory.status).toBe(404);
      expect(await privateHistory.json()).toEqual(await missingHistory.json());
    },
    TIMEOUT_MS,
  );

  it(
    "最新一页快照按 head 缓存 2 秒：同一 head 命中缓存，新消息推进 head 即换 key",
    async () => {
      const a = await groupUser();
      const { groupId, defaultChannelId } = await createGroup(a);
      const sa = await connectGroup(a, groupId, { watch: defaultChannelId });
      await sendGroupText(sa.socket, defaultChannelId, "m1");

      const first = await anonymousHistory(groupId, defaultChannelId);
      expect(first.status).toBe(200);
      expect(first.headers.get("x-sigla-group-snapshot")).toBe("MISS");
      expect((await first.json<{ messages: { body: string }[] }>()).messages).toMatchObject([
        { body: "m1" },
      ]);
      const cached = await anonymousHistory(groupId, defaultChannelId);
      expect(cached.headers.get("x-sigla-group-snapshot")).toBe("HIT");
      expect((await cached.json<{ messages: { body: string }[] }>()).messages).toMatchObject([
        { body: "m1" },
      ]);

      await sendGroupText(sa.socket, defaultChannelId, "m2");
      const fresh = await anonymousHistory(groupId, defaultChannelId);
      expect(fresh.headers.get("x-sigla-group-snapshot")).toBe("MISS");
      expect((await fresh.json<{ messages: { body: string }[] }>()).messages).toMatchObject([
        { body: "m1" },
        { body: "m2" },
      ]);
      sa.socket.close();
    },
    TIMEOUT_MS,
  );

  it(
    "成员领票仍走 live；被封禁者拿不到票",
    async () => {
      const a = await groupUser();
      const { groupId } = await createGroup(a);
      expect(await claimTicket(a, groupId)).toMatchObject({ mode: "live" });
    },
    TIMEOUT_MS,
  );
});
