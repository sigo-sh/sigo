import { beforeEach, describe, expect, it } from "vitest";

import type { GroupRole } from "../../../domain/social.types";
import { COMMUNITY_TERMS_VERSION, DEFAULT_SOCIAL_SETTINGS } from "../../../domain/socialSettings";
import { createFakeGroupHost, type FakeGroupHost } from "../../../testing/fakeGroupHost";
import {
  createFakeSocialStanding,
  type FakeSocialStanding,
} from "../../../testing/fakeSocialStanding";
import { createGroupEntry, type GroupEntryService } from "../entry/groupEntry";
import { createGroupViewPresenter } from "../entry/groupViewPresenter";
import { unwrap } from "../groupOutcome";
import {
  createGroupContent,
  type GroupContentHost,
  type GroupContentService,
  type GroupHistoryBody,
} from "./groupContentService";

const NOW = "2026-11-17T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const DAY_MS = 24 * 60 * 60 * 1000;
const SECRET = "s".repeat(32);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

let standing: FakeSocialStanding;
let groups: FakeGroupHost;
let entry: GroupEntryService;
let objects: Map<string, Uint8Array>;
let putFails: boolean;
let cache: Map<string, GroupHistoryBody>;
let roles: Map<string, GroupRole>;
let showsTrading: Set<string>;
let ulid = 0;

function seedUser(userId: string) {
  standing.users.set(userId, {
    createdAt: new Date(NOW_MS - 30 * DAY_MS).toISOString(),
    walletAddress: `0xABC${userId}`,
    username: userId,
    usernameAcquiredAt: null,
    badge: "none",
  });
  standing.settings.set(userId, {
    ...DEFAULT_SOCIAL_SETTINGS,
    userId,
    communityTermsAcceptedAt: NOW,
    communityTermsVersion: COMMUNITY_TERMS_VERSION,
  });
}

function contentWith(host: GroupContentHost = groups.host): GroupContentService {
  return createGroupContent({
    host,
    standing: standing.standing,
    users: {
      findUser: (userId) =>
        Promise.resolve(
          standing.users.has(userId)
            ? {
                username: userId,
                showTradingStats: showsTrading.has(userId),
                walletAddress: `0xABC${userId}`,
              }
            : null,
        ),
    },
    roles: (_groupId, userIds) =>
      Promise.resolve(
        new Map(userIds.flatMap((id) => (roles.has(id) ? [[id, roles.get(id)!] as const] : []))),
      ),
    archive: () => ({
      nowMs: NOW_MS,
      readSegment: () => Promise.resolve(null),
      signMedia: () => Promise.resolve(null),
    }),
    snapshotCache: {
      get: (key) => Promise.resolve(cache.get(key) ?? null),
      put: (key, body) => {
        cache.set(key, body);
        return Promise.resolve();
      },
    },
    objects: {
      put(objectKey, bytes) {
        if (putFails) return Promise.reject(new Error("r2 down"));
        objects.set(objectKey, bytes);
        return Promise.resolve();
      },
      delete(objectKey) {
        objects.delete(objectKey);
        return Promise.resolve();
      },
    },
    scanImage: () => Promise.resolve({ ok: true }),
    newUlid: () => `01KS1G1A${String(++ulid).padStart(18, "0")}`,
    newGuestId: () => "guest_1",
    ticketSecret: () => SECRET,
  });
}

let content: GroupContentService;

beforeEach(() => {
  ulid = 0;
  standing = createFakeSocialStanding({ nowMs: NOW_MS });
  groups = createFakeGroupHost({ nowMs: NOW_MS });
  objects = new Map();
  putFails = false;
  cache = new Map();
  roles = new Map();
  showsTrading = new Set();
  entry = createGroupEntry({
    users: { isNamed: (userId) => Promise.resolve(standing.users.has(userId)) },
    host: groups.host,
    standing: standing.standing,
    newUlid: () => `01KS1G1B${String(++ulid).padStart(18, "0")}`,
    ticketSecret: () => SECRET,
    presenter: createGroupViewPresenter({
      templates: () => Promise.reject(new Error("自建群不读模板")),
      boundMarkets: () => Promise.reject(new Error("自建群不查绑定市场")),
      appeals: { findAppealsByDispositions: () => Promise.resolve([]) },
      standing: standing.standing,
    }),
  });
  content = contentWith();
});

/** owner 建群（member 加入公开群）；回群与默认频道 ID。 */
async function group(
  visibility: "public" | "private" = "public",
): Promise<{ readonly groupId: string; readonly channelId: string }> {
  seedUser("owner");
  seedUser("member");
  const created = unwrap(await entry.create("owner", "Alpha", NOW_MS, { visibility }));
  if (visibility === "public") unwrap(await entry.join("member", created.groupId, NOW_MS));
  return { groupId: created.groupId, channelId: created.defaultChannelId };
}

async function ban(groupId: string, userId: string): Promise<void> {
  const banned = await groups.host.moderateMember(groupId, {
    userId: "owner",
    targetUserId: userId,
    action: "member_ban",
    reason: "spam",
    detail: null,
    now: NOW,
    nowMs: NOW_MS,
  });
  expect(banned.ok).toBe(true);
}

describe("createGroupContent：历史与置顶", () => {
  it("成员读历史：不走快照缓存", async () => {
    const { groupId, channelId } = await group();
    expect(await content.history("member", groupId, channelId, {})).toMatchObject({
      ok: true,
      value: { snapshot: null, body: { hasOlder: false } },
    });
    expect(cache.size).toBe(0);
  });

  it("访客读最新一页：首次 MISS 写缓存，再读 HIT 不进群 DO 的 history", async () => {
    const { groupId, channelId } = await group();
    expect(await content.history(null, groupId, channelId, {})).toMatchObject({
      ok: true,
      value: { snapshot: "MISS" },
    });
    groups.calls.length = 0;
    expect(await content.history(null, groupId, channelId, {})).toMatchObject({
      ok: true,
      value: { snapshot: "HIT" },
    });
    expect(groups.calls.map((call) => call.method)).toEqual(["access"]);
  });

  it("被封禁 ⇒ BANNED；私密群非成员 ⇒ CHANNEL_NOT_FOUND（与不存在同答）", async () => {
    const { groupId, channelId } = await group();
    await ban(groupId, "member");
    expect(await content.history("member", groupId, channelId, {})).toEqual({
      ok: false,
      error: "BANNED",
    });
    const secret = await group("private");
    expect(await content.history("member", secret.groupId, secret.channelId, {})).toEqual({
      ok: false,
      error: "CHANNEL_NOT_FOUND",
    });
    expect(await content.pins("member", secret.groupId, secret.channelId)).toEqual({
      ok: false,
      error: "CHANNEL_NOT_FOUND",
    });
  });

  it("冷段读计划连续两次过期 ⇒ SERVICE_UNAVAILABLE", async () => {
    const { groupId, channelId } = await group();
    const stale = contentWith({
      ...groups.host,
      history: () =>
        Promise.resolve({
          messages: [],
          hasOlder: false,
          archive: {
            groupId,
            channelId,
            before: 1,
            need: 1,
            segments: [{ key: "gone", firstSeq: 1, lastSeq: 1 }],
            erasedSeqs: [],
            erasedSenders: [],
            visibility: "public",
            audience: "members",
            viewerId: "member",
          },
        }),
    });
    expect(await stale.history("member", groupId, channelId, {})).toEqual({
      ok: false,
      error: "SERVICE_UNAVAILABLE",
    });
  });

  it("成员读置顶：空列表", async () => {
    const { groupId, channelId } = await group();
    expect(await content.pins("member", groupId, channelId)).toEqual({ ok: true, value: [] });
  });
});

describe("createGroupContent：发言者", () => {
  it("私密群非成员 / 被封禁 ⇒ GROUP_NOT_FOUND", async () => {
    const secret = await group("private");
    expect(await content.speakers("member", secret.groupId, ["owner"])).toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
    const { groupId } = await group();
    await ban(groupId, "member");
    expect(await content.speakers("member", groupId, ["owner"])).toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
  });

  it("地址只给开了公开交易表现的人；角色读投影、运营身份现查", async () => {
    const { groupId } = await group();
    roles.set("owner", "owner");
    showsTrading.add("owner");
    standing.operators.set("member", "op_1");
    expect(await content.speakers(null, groupId, ["owner", "member", "ghost"])).toEqual({
      ok: true,
      value: [
        { userId: "owner", role: "owner", operator: false, address: "0xabcowner" },
        { userId: "member", role: null, operator: true },
        { userId: "ghost", role: null, operator: false },
      ],
    });
  });
});

describe("createGroupContent：群图片", () => {
  it("非成员领不到上传票据 ⇒ 群 DO 的拒绝码，不写 R2", async () => {
    const { groupId, channelId } = await group();
    seedUser("stranger");
    const result = await content.uploadMedia("stranger", groupId, channelId, {
      bytes: PNG,
      width: null,
      height: null,
    });
    expect(result).toEqual({ ok: false, error: "NOT_MEMBER" });
    expect(objects.size).toBe(0);
  });

  it("成员上传：写 R2 标完成；R2 写失败 ⇒ 丢票据 + SERVICE_UNAVAILABLE", async () => {
    const { groupId, channelId } = await group();
    const uploaded = await content.uploadMedia("owner", groupId, channelId, {
      bytes: PNG,
      width: 10,
      height: 10,
    });
    expect(uploaded.ok).toBe(true);
    expect(objects.size).toBe(1);
    putFails = true;
    expect(
      await content.uploadMedia("owner", groupId, channelId, {
        bytes: PNG,
        width: null,
        height: null,
      }),
    ).toEqual({ ok: false, error: "SERVICE_UNAVAILABLE" });
    expect(groups.calls.filter((call) => call.method === "discardMediaUpload")).toHaveLength(1);
  });

  it("非图片 ⇒ UNSUPPORTED_IMAGE_TYPE；读不到的附件 ⇒ MEDIA_NOT_FOUND", async () => {
    const { groupId, channelId } = await group();
    expect(
      await content.uploadMedia("owner", groupId, channelId, {
        bytes: new Uint8Array([1]),
        width: null,
        height: null,
      }),
    ).toEqual({ ok: false, error: "UNSUPPORTED_IMAGE_TYPE" });
    expect(await content.mediaObject("member", groupId, "01KS1G1AZZZZZZZZZZZZZZZZZZ", 0)).toEqual({
      ok: false,
      error: "MEDIA_NOT_FOUND",
    });
  });
});

describe("createGroupContent：WS 接入", () => {
  const upgrade = () =>
    new Request("https://api.test/socket", { headers: { Upgrade: "websocket" } });

  it("没有 / 伪造的票据 ⇒ TICKET_INVALID，不碰分片", async () => {
    const { groupId } = await group();
    expect(await content.connect(groupId, null, upgrade(), NOW_MS)).toEqual({
      ok: false,
      error: "TICKET_INVALID",
    });
    expect(await content.connect(groupId, "abc.def", upgrade(), NOW_MS)).toEqual({
      ok: false,
      error: "TICKET_INVALID",
    });
    expect(groups.calls.some((call) => call.method === "openFanout")).toBe(false);
  });

  it("成员票据转给分片：带角色与运营身份；访客票据给一次性访客 id", async () => {
    const { groupId } = await group();
    standing.operators.set("owner", "op_1");
    const { ticket } = unwrap(await entry.claimTicket("owner", groupId, NOW_MS));
    const opened = await content.connect(groupId, ticket, upgrade(), NOW_MS);
    expect(opened.ok && (await opened.value.json())).toEqual({
      shard: 0,
      connection: { groupId, userId: "owner", role: "owner", operatorCandidate: true },
    });
    const guest = unwrap(await entry.claimTicket(null, groupId, NOW_MS));
    const visitor = await content.connect(groupId, guest.ticket, upgrade(), NOW_MS);
    expect(visitor.ok && (await visitor.value.json())).toMatchObject({
      connection: { userId: "guest_1", role: null, operatorCandidate: false },
    });
  });
});
