import { beforeEach, describe, expect, it } from "vitest";

import { GROUP_SCHEMA_MIGRATIONS } from "../../infrastructure/sqlite/group/groupMigrations";
import { migrateChannelSchema } from "../../infrastructure/sqlite/migrate";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";
import { ackGroupProjection, dueGroupProjections } from "../../testing/groupOutboxProbe";
import { createNodeSqliteStorage } from "../../testing/nodeSqliteStorage";
import {
  createUserGroup,
  groupMessages24h,
  groupPurgeReady,
  groupViewFor,
  joinGroupMember,
  leaveGroupMember,
  projectGroupProfileChange,
  recordGroupMessageActivity,
  requestAutoGroupPurge,
} from "./groupAuthority";
import { groupMessagesBefore, postGroupMessage } from "./groupMessages";
import { groupMemberSocialSuspended } from "./groupSendState";
import { applyGroupSocialSuspension } from "./moderation/groupGovernance";

const NOW = "2026-11-11T00:00:00.000Z";
const NOW_MS = Date.parse(NOW);
const GROUP = "grp_01KS1G1A0000000000000000AA";
const CHANNEL = "ch_01KS1G1A0000000000000000AB";

let storage: ChannelStorage;
let ulid = 0;
const nextUlid = () => `01KS1G1A${String(++ulid).padStart(18, "0")}`;
/** 群 DO 层的成员快照（生产里由 Worker 算好；测试按可信成员，专测发送本身不受冷静期 / 限速干扰）。 */
const SNAPSHOT = {
  trustTier: "verified" as const,
  snapshotAtMs: NOW_MS,
  suspended: false,
  termsAccepted: true,
};

function create(ownerId = "owner") {
  return createUserGroup(storage, {
    groupId: GROUP,
    defaultChannelId: CHANNEL,
    name: "Alpha",
    ownerId,
    now: NOW,
    nowMs: NOW_MS,
    ownerSnapshot: SNAPSHOT,
  });
}

function send(senderId: string, body: unknown, clientMessageId = nextUlid()) {
  return postGroupMessage(storage, {
    senderId,
    clientMessageId,
    channelId: CHANNEL,
    body,
    now: NOW,
    nowMs: NOW_MS,
  });
}

beforeEach(() => {
  storage = createNodeSqliteStorage();
  migrateChannelSchema(storage, GROUP_SCHEMA_MIGRATIONS, () => new Date(NOW));
});

describe("建群", () => {
  it("建出群资料、默认频道与 owner；同一 owner 重放幂等", () => {
    expect(create()).toEqual({ ok: true, value: { defaultChannelId: CHANNEL } });
    expect(create()).toEqual({ ok: true, value: { defaultChannelId: CHANNEL } });
    expect(create("someone-else")).toEqual({ ok: false, error: "GROUP_NOT_FOUND" });
    expect(groupViewFor(storage, "owner")).toMatchObject({
      groupId: GROUP,
      name: "Alpha",
      origin: "user",
      visibility: "public",
      memberCount: 1,
      myRole: "owner",
      channels: [{ channelId: CHANNEL, isDefault: true, audience: "members", lastSeq: 0 }],
    });
  });

  it("目录与 owner 成员关系各排一份投影", () => {
    create();
    const due = dueGroupProjections(storage, NOW_MS);
    expect(due.map((delivery) => delivery.projection)).toEqual([
      expect.objectContaining({ kind: "directory", groupId: GROUP, memberCount: 1 }),
      expect.objectContaining({ kind: "membership", userId: "owner", role: "owner" }),
      // ADR-0281 §3：成员关系同时投给本人收件箱 DO，带上加入时各频道 head。
      expect.objectContaining({
        kind: "inboxMembership",
        userId: "owner",
        role: "owner",
        heads: [{ channelId: CHANNEL, lastSeq: 0 }],
      }),
    ]);
  });
});

describe("加入与退出", () => {
  beforeEach(() => void create());

  it("公开群直接加入为 member，幂等；访客视图 myRole = null", () => {
    expect(groupViewFor(storage, "bob")?.myRole).toBeNull();
    expect(
      joinGroupMember(storage, { userId: "bob", now: NOW, nowMs: NOW_MS, snapshot: SNAPSHOT }),
    ).toEqual({
      ok: true,
      value: { role: "member", joined: true },
    });
    expect(
      joinGroupMember(storage, { userId: "bob", now: NOW, nowMs: NOW_MS, snapshot: SNAPSHOT }),
    ).toEqual({
      ok: true,
      value: { role: "member", joined: false },
    });
    expect(groupViewFor(storage, "bob")).toMatchObject({ myRole: "member", memberCount: 2 });
  });

  it("退群幂等；owner 须先转让", () => {
    joinGroupMember(storage, { userId: "bob", now: NOW, nowMs: NOW_MS, snapshot: SNAPSHOT });
    expect(leaveGroupMember(storage, { userId: "bob", nowMs: NOW_MS })).toEqual({
      ok: true,
      value: { left: true },
    });
    expect(leaveGroupMember(storage, { userId: "bob", nowMs: NOW_MS })).toEqual({
      ok: true,
      value: { left: false },
    });
    expect(leaveGroupMember(storage, { userId: "owner", nowMs: NOW_MS })).toEqual({
      ok: false,
      error: "OWNER_MUST_TRANSFER",
    });
    expect(groupViewFor(storage, "owner")?.memberCount).toBe(1);
  });

  it("退群把成员关系投影改成 role = null（D1 侧删行）", () => {
    joinGroupMember(storage, { userId: "bob", now: NOW, nowMs: NOW_MS, snapshot: SNAPSHOT });
    for (const delivery of dueGroupProjections(storage, NOW_MS))
      ackGroupProjection(storage, delivery.target);
    leaveGroupMember(storage, { userId: "bob", nowMs: NOW_MS });
    expect(dueGroupProjections(storage, NOW_MS).map((delivery) => delivery.projection)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "membership", userId: "bob", role: null }),
      ]),
    );
  });

  it("群资料 / 频道变更重投全员时保留禁言到期（成员列表「Muted · 剩余」不被冲掉）", () => {
    joinGroupMember(storage, { userId: "bob", now: NOW, nowMs: NOW_MS, snapshot: SNAPSHOT });
    storage.sql.exec(
      "UPDATE group_members SET timed_out_until = ? WHERE user_id = ?",
      "2026-11-12T00:00:00.000Z",
      "bob",
    );
    for (const delivery of dueGroupProjections(storage, NOW_MS))
      ackGroupProjection(storage, delivery.target);
    projectGroupProfileChange(storage, NOW_MS);
    expect(dueGroupProjections(storage, NOW_MS).map((delivery) => delivery.projection)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "membership",
          userId: "bob",
          timedOutUntil: "2026-11-12T00:00:00.000Z",
        }),
      ]),
    );
  });

  it("没建过的群：加入 / 退出都答 GROUP_NOT_FOUND", () => {
    const empty = createNodeSqliteStorage();
    migrateChannelSchema(empty, GROUP_SCHEMA_MIGRATIONS, () => new Date(NOW));
    expect(
      joinGroupMember(empty, { userId: "bob", now: NOW, nowMs: NOW_MS, snapshot: SNAPSHOT }),
    ).toEqual({
      ok: false,
      error: "GROUP_NOT_FOUND",
    });
    expect(groupViewFor(empty, "bob")).toBeNull();
  });
});

describe("发消息与历史", () => {
  beforeEach(() => {
    create();
    joinGroupMember(storage, { userId: "bob", now: NOW, nowMs: NOW_MS, snapshot: SNAPSHOT });
  });

  it("成员发送按频道递增定序", () => {
    const first = send("owner", " hi ");
    const second = send("bob", "yo");
    expect(first).toMatchObject({ ok: true, duplicate: false, message: { seq: 1, body: "hi" } });
    expect(second).toMatchObject({ ok: true, message: { seq: 2, senderId: "bob" } });
    expect(groupViewFor(storage, "bob")?.channels[0]?.lastSeq).toBe(2);
  });

  it("同一 clientMessageId 重发幂等：原样回第一条、不再占序号", () => {
    const id = nextUlid();
    send("bob", "once", id);
    expect(send("bob", "once", id)).toMatchObject({
      ok: true,
      duplicate: true,
      message: { seq: 1, body: "once" },
    });
    expect(send("owner", "steal", id)).toEqual({ ok: false, error: "MESSAGE_ID_CONFLICT" });
    expect(send("bob", "next")).toMatchObject({ message: { seq: 2 } });
  });

  it("社交撤权镜像带到期：到期前被拒，到期后自动恢复发言（SIGLA-2345）", () => {
    const until = new Date(NOW_MS + 60_000).toISOString();
    applyGroupSocialSuspension(storage, { userId: "bob", suspended: true, until, now: NOW });
    expect(send("bob", "blocked")).toEqual({ ok: false, error: "SOCIAL_SUSPENDED" });
    expect(groupMemberSocialSuspended(storage, "bob", NOW_MS + 59_999)).toBe(true);
    expect(groupMemberSocialSuspended(storage, "bob", NOW_MS + 60_000)).toBe(false);
    const later = new Date(NOW_MS + 60_000).toISOString();
    expect(
      postGroupMessage(storage, {
        senderId: "bob",
        clientMessageId: nextUlid(),
        channelId: CHANNEL,
        body: "back",
        now: later,
        nowMs: NOW_MS + 60_000,
      }),
    ).toMatchObject({ ok: true, message: { body: "back" } });
  });

  it("非成员发言被拒 NOT_MEMBER；退群后同样被拒", () => {
    expect(send("stranger", "hello")).toEqual({ ok: false, error: "NOT_MEMBER" });
    leaveGroupMember(storage, { userId: "bob", nowMs: NOW_MS });
    expect(send("bob", "still here?")).toEqual({ ok: false, error: "NOT_MEMBER" });
  });

  it("空正文 / 畸形幂等键 / 不存在的频道", () => {
    expect(send("bob", "   ")).toEqual({ ok: false, error: "INVALID_BODY" });
    expect(send("bob", "x", "not-a-ulid")).toEqual({ ok: false, error: "BAD_REQUEST" });
    expect(
      postGroupMessage(storage, {
        senderId: "bob",
        clientMessageId: nextUlid(),
        channelId: "ch_01KS1G1A0000000000000000ZZ",
        body: "x",
        now: NOW,
        nowMs: NOW_MS,
      }),
    ).toEqual({ ok: false, error: "CHANNEL_NOT_FOUND" });
  });

  it("历史 keyset：最新一页 + before 往前翻，按 seq 正序", () => {
    for (let index = 1; index <= 5; index += 1) send("owner", `m${index}`);
    const latest = groupMessagesBefore(storage, {
      userId: "bob",
      channelId: CHANNEL,
      before: null,
      limit: 2,
    });
    expect(latest?.messages.map((message) => message.seq)).toEqual([4, 5]);
    expect(latest?.hasOlder).toBe(true);
    const older = groupMessagesBefore(storage, {
      userId: "bob",
      channelId: CHANNEL,
      before: 2,
      limit: 2,
    });
    expect(older).toMatchObject({ messages: [{ seq: 1, body: "m1" }], hasOlder: false });
  });

  it("公开群访客也能读历史（members 受众）", () => {
    send("owner", "public");
    expect(
      groupMessagesBefore(storage, {
        userId: "viewer",
        channelId: CHANNEL,
        before: null,
        limit: 50,
      })?.messages,
    ).toHaveLength(1);
  });
});

describe("近 24 小时消息数（ADR-0284 §5）", () => {
  it("发消息记小时桶；目录投影随 60 秒节流带上 messages24h", () => {
    create();
    const later = NOW_MS + 61_000;
    postGroupMessage(storage, {
      senderId: "owner",
      clientMessageId: nextUlid(),
      channelId: CHANNEL,
      body: "hello",
      now: new Date(later).toISOString(),
      nowMs: later,
    });
    const directory = dueGroupProjections(storage, later).find(
      (delivery) => delivery.projection.kind === "directory",
    );
    expect(directory?.projection).toMatchObject({ kind: "directory", messages24h: 1 });
  });

  it("桶只数最近 24 小时：更早的桶被清掉", () => {
    create();
    recordGroupMessageActivity(storage, NOW_MS);
    expect(groupMessages24h(storage, NOW_MS)).toBe(1);
    const nextDay = NOW_MS + 25 * 60 * 60 * 1000;
    recordGroupMessageActivity(storage, nextDay);
    expect(groupMessages24h(storage, nextDay)).toBe(1);
  });
});

describe("保留期满删除的准备（SIG-52 review #5）", () => {
  it("投影 outbox 还有 dead 行：不算准备好（不清群，免得成员收件箱留幽灵群）；行没了才算", () => {
    create();
    expect(
      joinGroupMember(storage, { userId: "m1", now: NOW, nowMs: NOW_MS, snapshot: SNAPSHOT }).ok,
    ).toBe(true);
    for (const due of dueGroupProjections(storage, NOW_MS)) ackGroupProjection(storage, due.target);
    expect(requestAutoGroupPurge(storage, NOW_MS)).toBe(true);
    const pending = dueGroupProjections(storage, NOW_MS);
    expect(pending.length).toBeGreaterThan(0);
    expect(groupPurgeReady(storage)).toBe(false);

    const [dead, ...rest] = pending;
    for (const due of rest) ackGroupProjection(storage, due.target);
    storage.sql.exec("UPDATE outbox SET dead_at = ? WHERE coalesce_key = ?", NOW_MS, dead!.target);
    expect(groupPurgeReady(storage)).toBe(false);

    ackGroupProjection(storage, dead!.target);
    expect(groupPurgeReady(storage)).toBe(true);
  });
});
