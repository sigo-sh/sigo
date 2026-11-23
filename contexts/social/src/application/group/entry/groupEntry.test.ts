import { beforeEach, describe, expect, it } from "vitest";

import { COMMUNITY_TERMS_VERSION, DEFAULT_SOCIAL_SETTINGS } from "../../../domain/socialSettings";
import { createFakeGroupHost, type FakeGroupHost } from "../../../testing/fakeGroupHost";
import {
  createFakeSocialStanding,
  type FakeSocialStanding,
} from "../../../testing/fakeSocialStanding";
import { unwrap } from "../groupOutcome";
import { createGroupEntry, type GroupEntryService } from "./groupEntry";
import { createGroupViewPresenter } from "./groupViewPresenter";

const NOW = "2026-11-17T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const DAY_MS = 24 * 60 * 60 * 1000;

let standing: FakeSocialStanding;
let groups: FakeGroupHost;
let named: Set<string>;
let entry: GroupEntryService;
let ulid = 0;

function seedUser(userId: string, options: { readonly accepted?: boolean } = {}) {
  named.add(userId);
  standing.users.set(userId, {
    createdAt: new Date(NOW_MS - 30 * DAY_MS).toISOString(),
    walletAddress: `0x${userId}`,
    username: userId,
    usernameAcquiredAt: null,
    badge: "none",
  });
  standing.settings.set(userId, {
    ...DEFAULT_SOCIAL_SETTINGS,
    userId,
    communityTermsAcceptedAt: options.accepted === false ? null : NOW,
    communityTermsVersion: options.accepted === false ? null : COMMUNITY_TERMS_VERSION,
  });
}

beforeEach(() => {
  ulid = 0;
  standing = createFakeSocialStanding({ nowMs: NOW_MS });
  groups = createFakeGroupHost({ nowMs: NOW_MS });
  named = new Set();
  // 视图拼装本身由 groupViewPresenter.test.ts 覆盖；这里接真 presenter、端口只给自建群用得到的空实现。
  const presenter = createGroupViewPresenter({
    templates: () => Promise.reject(new Error("自建群不读模板")),
    boundMarkets: () => Promise.reject(new Error("自建群不查绑定市场")),
    appeals: { findAppealsByDispositions: () => Promise.resolve([]) },
    standing: standing.standing,
  });
  entry = createGroupEntry({
    users: { isNamed: (userId) => Promise.resolve(named.has(userId)) },
    host: groups.host,
    standing: standing.standing,
    newUlid: () => `01KS1G1A${String(++ulid).padStart(18, "0")}`,
    ticketSecret: () => "s".repeat(32),
    presenter,
  });
});

async function ownGroup(ownerId = "owner"): Promise<string> {
  seedUser(ownerId);
  return unwrap(await entry.create(ownerId, "Alpha", NOW_MS)).groupId;
}

describe("createGroupEntry", () => {
  it("建群把 standing 快照透传给 host", async () => {
    seedUser("owner");
    const created = unwrap(await entry.create("owner", "Alpha", NOW_MS, { visibility: "private" }));
    const call = groups.calls.find((item) => item.method === "create");
    expect(call?.groupId).toBe(created.groupId);
    expect(call?.input).toMatchObject({
      ownerId: "owner",
      visibility: "private",
      ownerSnapshot: unwrap(await entry.snapshotOf("owner", NOW_MS)),
    });
    expect(unwrap(await entry.snapshotOf("owner", NOW_MS))).toEqual({
      trustTier: "standard",
      snapshotAtMs: NOW_MS,
      suspended: false,
      suspendedUntil: null,
      termsAccepted: true,
      operator: false,
    });
  });

  it("加入把 standing 快照透传给 host（已成交 ⇒ verified）", async () => {
    const groupId = await ownGroup();
    seedUser("alice");
    standing.tradedAddresses.add("0xalice");
    expect(await entry.join("alice", groupId, NOW_MS)).toEqual({
      ok: true,
      value: { role: "member" },
    });
    const call = groups.calls.find((item) => item.method === "join");
    expect(call?.input).toMatchObject({
      userId: "alice",
      snapshot: { trustTier: "verified", termsAccepted: true, suspended: false },
    });
  });

  it("未设用户名：建群 / 加入都拒 USERNAME_REQUIRED，不碰 host", async () => {
    const groupId = await ownGroup();
    const before = groups.calls.length;
    await expect(entry.create("anon", "Beta", NOW_MS)).resolves.toEqual({
      ok: false,
      error: "USERNAME_REQUIRED",
    });
    await expect(entry.join("anon", groupId, NOW_MS)).resolves.toEqual({
      ok: false,
      error: "USERNAME_REQUIRED",
    });
    expect(groups.calls.slice(before)).toEqual([]);
  });

  it("无用户行（已注销）的快照 fail closed = USER_NOT_FOUND：加入不碰 host", async () => {
    const groupId = await ownGroup();
    // 用户名端口仍说「有」，只有 users 侧身份行没了：快照这一道也必须拦住。
    named.add("ghost");
    expect(await entry.snapshotOf("ghost", NOW_MS)).toEqual({
      ok: false,
      error: "USER_NOT_FOUND",
    });
    const before = groups.calls.length;
    expect(await entry.join("ghost", groupId, NOW_MS)).toEqual({
      ok: false,
      error: "USER_NOT_FOUND",
    });
    expect(groups.calls.slice(before)).toEqual([]);
  });

  it("群视图经 presenter；不存在 = GROUP_NOT_FOUND", async () => {
    const groupId = await ownGroup();
    expect(unwrap(await entry.view(groupId, "owner", NOW_MS))).toMatchObject({
      groupId,
      myRole: "owner",
      canMentionAll: true,
      canModerate: true,
      boundMarkets: [],
      termsAccepted: true,
    });
    await expect(entry.view("grp_01KS1G1A0000000000000000ZZ", null, NOW_MS)).resolves.toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
  });

  it("退群 / 领票：成员领票刷新快照，访客不刷", async () => {
    const groupId = await ownGroup();
    seedUser("alice");
    await entry.join("alice", groupId, NOW_MS);
    const ticket = unwrap(await entry.claimTicket("alice", groupId, NOW_MS));
    expect(ticket).toMatchObject({ shard: 0, mode: "live" });
    expect(ticket.ticket).not.toBe("");
    await entry.claimTicket(null, groupId, NOW_MS);
    expect(groups.calls.filter((item) => item.method === "refreshMemberSnapshot")).toHaveLength(1);
    expect(await entry.leave("alice", groupId, NOW_MS)).toEqual({
      ok: true,
      value: { left: true },
    });
  });
});
