/**
 * 群成员列表走 SOCIAL_DB 投影（SIGLA-2329）：keyset 每页 50、用户名前缀搜索、不唤醒群 DO。
 * 「不唤醒群 DO」的证明：只在 D1 里种一个群（目录行 + 成员行），群 DO 从未建过——接口照常分页，
 * 走 DO 的实现只会回 GROUP_NOT_FOUND。
 */
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { newUlid } from "@sigla/shared-kernel/server";
import type { GroupBanListResponse, GroupMemberPage } from "@sigla/social/server";

import { clock, resetUsers } from "../users/testing/pairingTestKit";
import {
  createGroup,
  createPrivateGroup,
  flushGroupProjections,
  groupUser,
  joinGroup,
  resetGroups,
  resetSocial,
  social,
  type DmUser,
} from "./testing/groupTestKit";

const TIMEOUT_MS = 30_000;

beforeEach(async () => {
  await resetUsers();
  await resetSocial();
  await resetGroups();
});

/** 只在 D1 种一个公开群（群 DO 不存在）。 */
async function seedD1OnlyGroup(visibility: "public" | "private" = "public"): Promise<string> {
  const groupId = `grp_${newUlid()}`;
  const now = new Date(clock.now()).toISOString();
  await env.SOCIAL_DB.prepare(
    `INSERT INTO group_directory (group_id, name, origin, visibility, owner_id, member_count,
       created_at, last_active_at, version)
     VALUES (?, 'Seeded', 'user', ?, 'owner-seed', 0, ?, ?, 1)`,
  )
    .bind(groupId, visibility, now, now)
    .run();
  return groupId;
}

async function seedMembership(
  groupId: string,
  userId: string,
  role: "owner" | "admin" | "moderator" | "member",
  joinedAt: string,
  timedOutUntil: string | null = null,
): Promise<void> {
  await env.SOCIAL_DB.prepare(
    `INSERT INTO group_memberships (user_id, group_id, role, joined_at, timed_out_until, version)
     VALUES (?, ?, ?, ?, ?, 1)`,
  )
    .bind(userId, groupId, role, joinedAt, timedOutUntil)
    .run();
}

/** USER_DB 种一个带用户名的用户（搜索候选）。 */
async function seedNamedUser(username: string, index: number): Promise<string> {
  const userId = newUlid();
  const now = new Date(clock.now()).toISOString();
  const wallet = `0x${index.toString(16).padStart(40, "0")}`;
  await env.USER_DB.batch([
    env.USER_DB.prepare(
      "INSERT INTO users (user_id, wallet_address, created_at, updated_at) VALUES (?, ?, ?, ?)",
    ).bind(userId, wallet, now, now),
    env.USER_DB.prepare(
      "INSERT INTO username_registry (username, user_id, acquired_at) VALUES (?, ?, ?)",
    ).bind(username, userId, now),
  ]);
  return userId;
}

async function members(user: DmUser, groupId: string, query: Record<string, string> = {}) {
  const search = new URLSearchParams(query).toString();
  return social(
    `/groups/${groupId}/members${search === "" ? "" : `?${search}`}`,
    "GET",
    undefined,
    user.token,
  );
}

async function allPages(user: DmUser, groupId: string, query: Record<string, string> = {}) {
  const pages: GroupMemberPage[] = [];
  let cursor: string | null = null;
  do {
    const response = await members(user, groupId, {
      ...query,
      ...(cursor === null ? {} : { cursor }),
    });
    expect(response.status).toBe(200);
    const page: GroupMemberPage = await response.json<GroupMemberPage>();
    pages.push(page);
    cursor = page.nextCursor;
  } while (cursor !== null && pages.length < 10);
  return pages;
}

const at = (minute: number) => new Date(Date.UTC(2026, 9, 1, 0, minute)).toISOString();

describe("浏览：keyset 每页 50，角色从高到低", () => {
  it(
    "群 DO 不存在也能分页（不唤醒群 DO）；staff 人数只在首页；禁言到期按当前时间过滤",
    async () => {
      const viewer = await groupUser();
      const groupId = await seedD1OnlyGroup();
      await seedMembership(groupId, "u-owner", "owner", at(0));
      await seedMembership(groupId, "u-admin-b", "admin", at(2));
      await seedMembership(groupId, "u-admin-a", "admin", at(1));
      await seedMembership(groupId, "u-mod", "moderator", at(3));
      // 同一加入时刻：user_id 兜底排序。
      for (let i = 0; i < 115; i += 1)
        await seedMembership(groupId, `u-m${String(i).padStart(3, "0")}`, "member", at(10));
      await seedMembership(groupId, viewer.userId, "member", at(20));
      const future = new Date(clock.now() + 3_600_000).toISOString();
      const past = new Date(clock.now() - 1_000).toISOString();
      await seedMembership(groupId, "u-muted", "member", at(30), future);
      await seedMembership(groupId, "u-expired", "member", at(31), past);

      const pages = await allPages(viewer, groupId);
      expect(pages.map((page) => page.members.length)).toEqual([50, 50, 22]);
      expect(pages[0]!.staffCount).toBe(4);
      expect(pages[1]!.staffCount).toBeUndefined();
      const all = pages.flatMap((page) => page.members);
      expect(new Set(all.map((member) => member.userId)).size).toBe(122);
      expect(all.slice(0, 5).map((member) => member.userId)).toEqual([
        "u-owner",
        "u-admin-a",
        "u-admin-b",
        "u-mod",
        "u-m000",
      ]);
      expect(all.at(-1)).toMatchObject({ userId: "u-expired", timedOutUntil: null });
      expect(all.find((member) => member.userId === "u-muted")?.timedOutUntil).toBe(future);
    },
    TIMEOUT_MS,
  );

  it(
    "访客不能读：公开群非成员 403、私密群非成员 404、未登录 401、坏游标 400",
    async () => {
      const member = await groupUser();
      const outsider = await groupUser();
      const publicGroup = await seedD1OnlyGroup("public");
      const privateGroup = await seedD1OnlyGroup("private");
      await seedMembership(publicGroup, member.userId, "member", at(1));
      expect((await members(outsider, publicGroup)).status).toBe(403);
      expect((await members(outsider, privateGroup)).status).toBe(404);
      expect((await social(`/groups/${publicGroup}/members`, "GET")).status).toBe(401);
      expect((await members(member, publicGroup, { cursor: "garbage" })).status).toBe(400);
    },
    TIMEOUT_MS,
  );
});

describe("搜索：用户名前缀（USER_DB keyset ∩ 本群投影）", () => {
  it("160 个同前缀候选里 80 个是成员：按用户名升序分两页；大小写 / @ 不敏感；非法形状回空", async () => {
    const viewer = await groupUser();
    const groupId = await seedD1OnlyGroup();
    await seedMembership(groupId, viewer.userId, "owner", at(0));
    const expected: string[] = [];
    for (let i = 0; i < 160; i += 1) {
      const username = `pfx${String(i).padStart(3, "0")}`;
      const userId = await seedNamedUser(username, i + 1);
      if (i % 2 === 0) {
        await seedMembership(groupId, userId, "member", at(1));
        expected.push(username);
      }
    }
    // 前缀外的成员不出现。
    const other = await seedNamedUser("otherguy", 999);
    await seedMembership(groupId, other, "member", at(2));

    const pages = await allPages(viewer, groupId, { q: "@PFX" });
    expect(pages.map((page) => page.members.length)).toEqual([50, 30]);
    expect(pages.flatMap((page) => page.members.map((member) => member.username))).toEqual(
      expected,
    );
    expect(pages[0]!.staffCount).toBeUndefined();

    const narrow = await allPages(viewer, groupId, { q: "pfx01" });
    expect(narrow.flatMap((page) => page.members.map((member) => member.username))).toEqual([
      "pfx010",
      "pfx012",
      "pfx014",
      "pfx016",
      "pfx018",
    ]);
    const invalid = await members(viewer, groupId, { q: "no spaces!" });
    expect(await invalid.json<GroupMemberPage>()).toEqual({ members: [], nextCursor: null });
  }, 60_000);
});

describe("真实写路径：群 DO 经 outbox 写投影", () => {
  it(
    "加入 / 禁言后投影可读（含禁言到期）；封禁名单 admin 可读、member 403",
    async () => {
      const owner = await groupUser();
      const member = await groupUser();
      const { groupId } = await createGroup(owner);
      expect((await joinGroup(member, groupId)).status).toBe(200);
      const timeout = await social(
        `/groups/${groupId}/moderation/members/${member.userId}`,
        "POST",
        { action: "timeout", reason: "spam", durationSeconds: 3600 },
        owner.token,
      );
      expect(timeout.status).toBe(200);
      await flushGroupProjections(groupId);
      const page = await (await members(owner, groupId)).json<GroupMemberPage>();
      expect(page.members.map((item) => [item.userId, item.role])).toEqual([
        [owner.userId, "owner"],
        [member.userId, "member"],
      ]);
      expect(page.members[1]!.timedOutUntil).not.toBeNull();
      expect(page.staffCount).toBe(1);

      const banned = await groupUser();
      expect((await joinGroup(banned, groupId)).status).toBe(200);
      expect(
        (
          await social(
            `/groups/${groupId}/moderation/members/${banned.userId}`,
            "POST",
            { action: "ban", reason: "scam" },
            owner.token,
          )
        ).status,
      ).toBe(200);
      const bans = await social(`/groups/${groupId}/bans`, "GET", undefined, owner.token);
      expect(bans.status).toBe(200);
      expect((await bans.json<GroupBanListResponse>()).bans).toEqual([
        expect.objectContaining({ userId: banned.userId, reason: "scam" }),
      ]);
      expect((await social(`/groups/${groupId}/bans`, "GET", undefined, member.token)).status).toBe(
        403,
      );
      // 私密群照样能读成员列表（成员）。
      const { groupId: privateId } = await createPrivateGroup(owner);
      await flushGroupProjections(privateId);
      expect((await members(owner, privateId)).status).toBe(200);
    },
    TIMEOUT_MS,
  );
});
