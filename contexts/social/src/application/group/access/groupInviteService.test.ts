import { beforeEach, describe, expect, it } from "vitest";

import {
  COMMUNITY_TERMS_VERSION,
  DEFAULT_SOCIAL_SETTINGS,
  type GroupInvitePolicy,
} from "../../../domain/socialSettings";
import { createFakeGroupHost, type FakeGroupHost } from "../../../testing/fakeGroupHost";
import {
  createFakeGroupInviteIndex,
  type FakeGroupInviteIndex,
} from "../../../testing/fakeGroupInviteIndex";
import {
  createFakeSocialStanding,
  type FakeSocialStanding,
} from "../../../testing/fakeSocialStanding";
import { createGroupEntry, type GroupEntryService } from "../entry/groupEntry";
import { createGroupViewPresenter } from "../entry/groupViewPresenter";
import { unwrap } from "../groupOutcome";
import { createGroupInvites, type GroupInvitesService } from "./groupInviteService";

const NOW = "2026-11-17T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const DAY_MS = 24 * 60 * 60 * 1000;
const UNKNOWN_TOKEN = "01KS1G1AZZZZZZZZZZZZZZZZZZ";

let standing: FakeSocialStanding;
let groups: FakeGroupHost;
let index: FakeGroupInviteIndex;
/** userId → 用户名（null = 没设）。 */
let usernames: Map<string, string | null>;
let deactivated: Set<string>;
/** `${follower}->${followee}`。 */
let follows: Set<string>;
let entry: GroupEntryService;
let invites: GroupInvitesService;
let ulid = 0;

function seedUser(
  userId: string,
  options: {
    readonly username?: string | null;
    readonly invitePolicy?: GroupInvitePolicy;
    readonly suspended?: boolean;
  } = {},
) {
  usernames.set(userId, options.username === undefined ? userId : options.username);
  standing.users.set(userId, {
    createdAt: new Date(NOW_MS - 30 * DAY_MS).toISOString(),
    walletAddress: `0x${userId}`,
    username: options.username === undefined ? userId : options.username,
    usernameAcquiredAt: null,
    badge: "none",
  });
  standing.settings.set(userId, {
    ...DEFAULT_SOCIAL_SETTINGS,
    userId,
    groupInvitePolicy: options.invitePolicy ?? "everyone",
    communityTermsAcceptedAt: NOW,
    communityTermsVersion: COMMUNITY_TERMS_VERSION,
    ...(options.suspended === true ? { socialSuspendedAt: NOW, socialSuspendedUntil: null } : {}),
  });
}

beforeEach(() => {
  ulid = 0;
  standing = createFakeSocialStanding({ nowMs: NOW_MS });
  groups = createFakeGroupHost({ nowMs: NOW_MS });
  index = createFakeGroupInviteIndex();
  usernames = new Map();
  deactivated = new Set();
  follows = new Set();
  const isNamed = (userId: string) => Promise.resolve((usernames.get(userId) ?? null) !== null);
  const usernameStateOf = (userId: string) =>
    Promise.resolve(
      deactivated.has(userId) || !usernames.has(userId)
        ? ("missing" as const)
        : usernames.get(userId) === null
          ? ("unnamed" as const)
          : ("named" as const),
    );
  entry = createGroupEntry({
    users: { isNamed },
    host: groups.host,
    standing: standing.standing,
    newUlid: () => `01KS1G1A${String(++ulid).padStart(18, "0")}`,
    ticketSecret: () => "s".repeat(32),
    presenter: createGroupViewPresenter({
      templates: () => Promise.reject(new Error("自建群不读模板")),
      boundMarkets: () => Promise.reject(new Error("自建群不查绑定市场")),
      appeals: { findAppealsByDispositions: () => Promise.resolve([]) },
      standing: standing.standing,
    }),
  });
  invites = createGroupInvites({
    host: groups.host,
    inviteIndex: index.index,
    users: {
      usernameStateOf,
      publicCardsOf: (userIds) =>
        Promise.resolve(
          userIds
            .filter((userId) => usernames.has(userId))
            .map((userId) => ({
              userId,
              username: usernames.get(userId) ?? null,
              displayName: `${userId} display`,
              deactivated: deactivated.has(userId),
            })),
        ),
      follows: (followerId, followeeId) =>
        Promise.resolve(follows.has(`${followerId}->${followeeId}`)),
    },
    settings: { load: (userId) => Promise.resolve(standing.settings.get(userId) ?? null) },
    snapshotOf: (userId, nowMs) => entry.snapshotOf(userId, nowMs),
  });
});

/** 注销：users 侧不再有身份行（`findUser` 只认未注销用户），公开卡片带 `deactivated`。 */
function deactivate(userId: string) {
  deactivated.add(userId);
  standing.users.delete(userId);
}

async function privateGroup(options: { readonly approvalRequired?: boolean } = {}) {
  seedUser("owner");
  const { groupId } = unwrap(
    await entry.create("owner", "Alpha", NOW_MS, {
      visibility: "private",
      ...(options.approvalRequired === undefined
        ? {}
        : { approvalRequired: options.approvalRequired }),
    }),
  );
  return groupId;
}

describe("createGroupInvites：邀请策略", () => {
  const cases: readonly {
    readonly policy: GroupInvitePolicy;
    readonly following: boolean;
    readonly allowed: boolean;
  }[] = [
    { policy: "everyone", following: false, allowed: true },
    { policy: "everyone", following: true, allowed: true },
    { policy: "following", following: false, allowed: false },
    { policy: "following", following: true, allowed: true },
    { policy: "nobody", following: false, allowed: false },
    { policy: "nobody", following: true, allowed: false },
  ];

  it.each(cases)(
    "策略 $policy × 对方关注我=$following ⇒ 预检 allowed=$allowed，发邀请同口径",
    async ({ policy, following, allowed }) => {
      const groupId = await privateGroup();
      seedUser("bob", { invitePolicy: policy });
      if (following) follows.add("bob->owner");
      expect(await invites.precheckInvitation("owner", groupId, "bob")).toEqual({
        ok: true,
        value: { allowed, reason: allowed ? null : "INVITE_POLICY" },
      });
      const sent = invites.invite("owner", groupId, "bob", NOW_MS);
      if (allowed)
        await expect(sent).resolves.toMatchObject({ ok: true, value: { inviteeId: "bob" } });
      else await expect(sent).resolves.toEqual({ ok: false, error: "INVITE_POLICY" });
    },
  );

  it("关注方向是「对方关注我」：我关注对方不算", async () => {
    const groupId = await privateGroup();
    seedUser("bob", { invitePolicy: "following" });
    follows.add("owner->bob");
    expect(await invites.precheckInvitation("owner", groupId, "bob")).toEqual({
      ok: true,
      value: { allowed: false, reason: "INVITE_POLICY" },
    });
  });

  it("对方没设用户名 = INVITE_POLICY；邀请自己 = BAD_REQUEST", async () => {
    const groupId = await privateGroup();
    seedUser("anon", { username: null });
    expect(await invites.precheckInvitation("owner", groupId, "anon")).toEqual({
      ok: true,
      value: { allowed: false, reason: "INVITE_POLICY" },
    });
    await expect(invites.invite("owner", groupId, "owner", NOW_MS)).resolves.toEqual({
      ok: false,
      error: "BAD_REQUEST",
    });
  });

  it("群内状态先于策略：已是成员 ⇒ ALREADY_MEMBER；非成员问私密群 ⇒ GROUP_NOT_FOUND", async () => {
    const groupId = await privateGroup();
    seedUser("bob", { invitePolicy: "nobody" });
    expect(await invites.precheckInvitation("owner", groupId, "owner")).toEqual({
      ok: true,
      value: { allowed: false, reason: "BAD_REQUEST" },
    });
    await expect(invites.precheckInvitation("bob", groupId, "owner")).resolves.toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
  });

  it("对方已注销 ⇒ 预检与发邀请都 USER_NOT_FOUND（不当成没设用户名的活人）", async () => {
    const groupId = await privateGroup();
    seedUser("bob");
    deactivate("bob");
    expect(await invites.precheckInvitation("owner", groupId, "bob")).toEqual({
      ok: false,
      error: "USER_NOT_FOUND",
    });
    expect(await invites.invite("owner", groupId, "bob", NOW_MS)).toEqual({
      ok: false,
      error: "USER_NOT_FOUND",
    });
    expect(groups.calls.filter((call) => call.method === "inviteMember")).toEqual([]);
  });

  it("发邀请带邀请人展示名快照（公开昵称优先）", async () => {
    const groupId = await privateGroup();
    seedUser("bob");
    await invites.invite("owner", groupId, "bob", NOW_MS);
    expect(groups.calls.find((call) => call.method === "inviteMember")?.input).toMatchObject({
      inviterName: "owner display",
    });
  });
});

describe("createGroupInvites：邀请链接", () => {
  it("建链接后 token 可经 inviteIndex 定位到群，预览与凭链接加入都走得通", async () => {
    const groupId = await privateGroup();
    const link = unwrap(
      await invites.createLink("owner", groupId, { ttl: "7d", maxUses: null }, NOW_MS),
    );
    expect(index.entries.get(link.token)).toBe(groupId);
    expect(unwrap(await invites.preview(link.token, NOW_MS))).toMatchObject({
      groupId,
      valid: true,
      approvalRequired: false,
    });
    seedUser("alice");
    expect(unwrap(await invites.joinByLink("alice", link.token, NOW_MS))).toEqual({
      status: "joined",
      role: "member",
    });
    expect(groups.calls.find((call) => call.method === "joinByInvite")?.input).toMatchObject({
      snapshot: { suspended: false, termsAccepted: true },
    });
  });

  it("未知 token ⇒ INVITE_NOT_FOUND（预览与加入都不碰 host）", async () => {
    seedUser("alice");
    await expect(invites.preview(UNKNOWN_TOKEN, NOW_MS)).resolves.toEqual({
      ok: false,
      error: "INVITE_NOT_FOUND",
    });
    await expect(invites.joinByLink("alice", UNKNOWN_TOKEN, NOW_MS)).resolves.toEqual({
      ok: false,
      error: "INVITE_NOT_FOUND",
    });
    expect(groups.calls).toEqual([]);
  });

  it("凭链接加入先查索引：未知 token 对未设用户名 / 撤权中的人也答 INVITE_NOT_FOUND，不读快照（SIG-42）", async () => {
    seedUser("anon", { username: null });
    seedUser("banned", { suspended: true });
    await expect(invites.joinByLink("anon", UNKNOWN_TOKEN, NOW_MS)).resolves.toEqual({
      ok: false,
      error: "INVITE_NOT_FOUND",
    });
    await expect(invites.joinByLink("banned", UNKNOWN_TOKEN, NOW_MS)).resolves.toEqual({
      ok: false,
      error: "INVITE_NOT_FOUND",
    });
    // 快照要读 HL 成交：没读 = 没走到快照。
    expect(standing.hlCalls()).toBe(0);
  });

  it("索引里有、群里没有的 token ⇒ INVITE_NOT_FOUND", async () => {
    const groupId = await privateGroup();
    index.entries.set(UNKNOWN_TOKEN, groupId);
    expect(unwrap(await invites.preview(UNKNOWN_TOKEN, NOW_MS))).toMatchObject({
      valid: false,
      error: "INVITE_NOT_FOUND",
    });
    seedUser("alice");
    await expect(invites.joinByLink("alice", UNKNOWN_TOKEN, NOW_MS)).resolves.toEqual({
      ok: false,
      error: "INVITE_NOT_FOUND",
    });
  });

  it("未设用户名凭链接加入被拒 USERNAME_REQUIRED；撤权中 ⇒ SOCIAL_SUSPENDED", async () => {
    const groupId = await privateGroup();
    const link = unwrap(
      await invites.createLink("owner", groupId, { ttl: "1d", maxUses: 1 }, NOW_MS),
    );
    seedUser("anon", { username: null });
    await expect(invites.joinByLink("anon", link.token, NOW_MS)).resolves.toEqual({
      ok: false,
      error: "USERNAME_REQUIRED",
    });
    seedUser("banned", { suspended: true });
    await expect(invites.joinByLink("banned", link.token, NOW_MS)).resolves.toEqual({
      ok: false,
      error: "SOCIAL_SUSPENDED",
    });
    expect(groups.calls.filter((call) => call.method === "joinByInvite")).toEqual([]);
  });

  it("已注销用户凭链接加入 / 接受邀请 ⇒ USER_NOT_FOUND，不进群 DO", async () => {
    const groupId = await privateGroup();
    const link = unwrap(
      await invites.createLink("owner", groupId, { ttl: "7d", maxUses: null }, NOW_MS),
    );
    seedUser("ghost");
    const invitation = unwrap(await invites.invite("owner", groupId, "ghost", NOW_MS));
    deactivate("ghost");
    expect(await invites.joinByLink("ghost", link.token, NOW_MS)).toEqual({
      ok: false,
      error: "USER_NOT_FOUND",
    });
    expect(
      await invites.respondInvitation("ghost", groupId, invitation.invitationId, true, NOW_MS),
    ).toEqual({ ok: false, error: "USER_NOT_FOUND" });
    expect(
      groups.calls.filter(
        (call) => call.method === "joinByInvite" || call.method === "respondInvitation",
      ),
    ).toEqual([]);
  });

  it("非 admin 建 / 列链接 ⇒ FORBIDDEN；撤销后链接列表里 active=false", async () => {
    const groupId = await privateGroup();
    seedUser("alice");
    await expect(
      invites.createLink("alice", groupId, { ttl: "never", maxUses: null }, NOW_MS),
    ).resolves.toEqual({ ok: false, error: "FORBIDDEN" });
    const link = unwrap(
      await invites.createLink("owner", groupId, { ttl: "never", maxUses: 10 }, NOW_MS),
    );
    expect(unwrap(await invites.revokeLink("owner", groupId, link.token, NOW_MS))).toMatchObject({
      token: link.token,
      active: false,
    });
    expect(unwrap(await invites.links("owner", groupId, NOW_MS))).toEqual([
      expect.objectContaining({ token: link.token, active: false }),
    ]);
  });
});

describe("createGroupInvites：入群申请与定向邀请回应", () => {
  it("开了审批：凭链接 ⇒ requested；列表带申请人公开资料（已注销的不带）；审批通过即入群", async () => {
    const groupId = await privateGroup({ approvalRequired: true });
    const link = unwrap(
      await invites.createLink("owner", groupId, { ttl: "7d", maxUses: null }, NOW_MS),
    );
    seedUser("alice");
    seedUser("ghost");
    const requested = unwrap(await invites.joinByLink("alice", link.token, NOW_MS));
    expect(requested.status).toBe("requested");
    // ghost 申请时还在，之后注销（直接经群 DO 落申请，standing 不留他的身份记忆）。
    const ghostRequest = unwrap(
      await groups.host.joinByInvite(groupId, {
        token: link.token,
        userId: "ghost",
        now: NOW,
        nowMs: NOW_MS,
        snapshot: {
          trustTier: "standard",
          snapshotAtMs: NOW_MS,
          suspended: false,
          termsAccepted: true,
        },
      }),
    );
    deactivate("ghost");
    const requests = unwrap(await invites.joinRequests("owner", groupId));
    expect(requests.find((r) => r.userId === "alice")?.applicant).toEqual({
      username: "alice",
      displayName: "alice display",
    });
    expect(requests.find((r) => r.userId === "ghost")).not.toHaveProperty("applicant");
    await expect(
      invites.decideJoinRequest("owner", groupId, "missing", "approve", NOW_MS),
    ).resolves.toEqual({ ok: false, error: "JOIN_REQUEST_NOT_FOUND" });
    expect(
      await invites.decideJoinRequest(
        "owner",
        groupId,
        requested.requestId ?? "",
        "approve",
        NOW_MS,
      ),
    ).toEqual({ ok: true, value: { joined: true } });
    expect(groups.calls.find((call) => call.method === "decideJoinRequest")?.input).toMatchObject({
      snapshot: { suspended: false },
    });
    // 已注销的申请人：批准 fail closed（不当新用户放进群），拒绝照常清掉申请且不读快照。
    const ghostId = ghostRequest.requestId ?? "";
    expect(await invites.decideJoinRequest("owner", groupId, ghostId, "approve", NOW_MS)).toEqual({
      ok: false,
      error: "USER_NOT_FOUND",
    });
    expect(await invites.decideJoinRequest("owner", groupId, ghostId, "reject", NOW_MS)).toEqual({
      ok: true,
      value: { joined: false },
    });
    expect(
      groups.calls.filter((call) => call.method === "decideJoinRequest").at(-1)?.input,
    ).not.toHaveProperty("snapshot");
  });

  it("接受邀请须有用户名且带快照；拒绝不读快照", async () => {
    const groupId = await privateGroup();
    seedUser("bob");
    const invitation = unwrap(await invites.invite("owner", groupId, "bob", NOW_MS));
    usernames.set("bob", null);
    await expect(
      invites.respondInvitation("bob", groupId, invitation.invitationId, true, NOW_MS),
    ).resolves.toEqual({ ok: false, error: "USERNAME_REQUIRED" });
    expect(
      await invites.respondInvitation("bob", groupId, invitation.invitationId, false, NOW_MS),
    ).toEqual({ ok: true, value: { joined: false } });
    expect(
      groups.calls.find((call) => call.method === "respondInvitation")?.input,
    ).not.toHaveProperty("snapshot");

    seedUser("carol");
    const second = unwrap(await invites.invite("owner", groupId, "carol", NOW_MS));
    expect(
      await invites.respondInvitation("carol", groupId, second.invitationId, true, NOW_MS),
    ).toEqual({ ok: true, value: { joined: true } });
  });
});
