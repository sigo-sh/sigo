// 收件箱 DO 的群条目（ADR-0281 §3 / §4，SIGLA-2290）：加入时游标从群头起（不会一进群几千条未读）、
// 已读只前进、退出删行、置顶与私信共用上限、公开群不能设 all。
import { describe, expect, it } from "vitest";

import { DM_PIN_LIMIT, type ConversationInboxUpdate } from "../../domain/value-objects/dmProtocol";
import type { GroupInboxMembershipUpdate } from "../../domain/value-objects/groupInboxProtocol";
import { INBOX_SCHEMA_MIGRATIONS } from "../../infrastructure/sqlite/inbox/inboxMigrations";
import { migrateChannelSchema } from "../../infrastructure/sqlite/migrate";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";
import { createNodeSqliteStorage } from "../../testing/nodeSqliteStorage";
import {
  applyGroupMembership,
  GroupInboxActionError,
  groupInboxEntries,
  markGroupChannelRead,
  readGroupEntry,
  setGroupNotify,
  setGroupPinned,
} from "./groupInbox";
import { applyInboxUpdate } from "./inboxProjection";

const NOW = Date.parse("2026-11-10T00:00:00.000Z");

function storage(): ChannelStorage {
  const store = createNodeSqliteStorage();
  migrateChannelSchema(store, INBOX_SCHEMA_MIGRATIONS, () => new Date(NOW));
  return store;
}

function membership(
  overrides: Partial<GroupInboxMembershipUpdate> = {},
): GroupInboxMembershipUpdate {
  return {
    groupId: "grp_01K00000000000000000000001",
    name: "BTC desk",
    visibility: "public",
    role: "member",
    joinedAt: new Date(NOW).toISOString(),
    archivedAt: null,
    heads: [{ channelId: "ch_01K00000000000000000000001", lastSeq: 42 }],
    version: 1,
    ...overrides,
  };
}

function dmUpdate(index: number): ConversationInboxUpdate {
  return {
    conversationId: `dm_${index}`,
    kind: "dm",
    peerId: `peer-${index}`,
    version: 1,
    lastSeq: 1,
    lastMessageId: "m1",
    lastSenderId: `peer-${index}`,
    preview: "hi",
    lastMessageAt: new Date(NOW + index).toISOString(),
    lastMessageUnsent: false,
    readSeq: 0,
    unreadCount: 1,
    folder: "primary",
    requestSignal: null,
  };
}

describe("成员关系投影", () => {
  it("加入时游标从当时各频道 head 开始（不把历史算成未读）", () => {
    const store = storage();
    const result = applyGroupMembership(store, membership(), NOW);
    expect(result.status).toBe("upsert");
    const entry = readGroupEntry(store, "grp_01K00000000000000000000001");
    expect(entry).toMatchObject({
      name: "BTC desk",
      role: "member",
      notify: "mentions",
      pinnedAt: null,
      reads: [{ channelId: "ch_01K00000000000000000000001", readSeq: 42 }],
    });
  });

  it("同一 version 重投幂等；加入后新建的频道游标缺省 0", () => {
    const store = storage();
    applyGroupMembership(store, membership(), NOW);
    expect(applyGroupMembership(store, membership(), NOW + 1).status).toBe("ignored");
    const updated = applyGroupMembership(
      store,
      membership({
        version: 2,
        name: "BTC desk 2",
        heads: [
          { channelId: "ch_01K00000000000000000000001", lastSeq: 42 },
          { channelId: "ch_01K00000000000000000000002", lastSeq: 9 },
        ],
      }),
      NOW + 2,
    );
    expect(updated.status).toBe("upsert");
    const entry = readGroupEntry(store, "grp_01K00000000000000000000001");
    expect(entry?.name).toBe("BTC desk 2");
    // 已在的频道游标不动，新频道缺省 0（新频道的内容都算新）。
    expect(entry?.reads).toEqual([
      { channelId: "ch_01K00000000000000000000001", readSeq: 42 },
      { channelId: "ch_01K00000000000000000000002", readSeq: 0 },
    ]);
  });

  it("退出 / 被移出：条目消失，事件日志记一条删行", () => {
    const store = storage();
    applyGroupMembership(store, membership(), NOW);
    const removed = applyGroupMembership(
      store,
      membership({ role: null, joinedAt: null, heads: [] }),
      NOW + 1,
    );
    expect(removed.status).toBe("removed");
    expect(groupInboxEntries(store)).toEqual([]);
    const rows = store.sql
      .exec<{ entry_json: string | null }>("SELECT entry_json FROM inbox_group_log ORDER BY rev")
      .toArray();
    expect(rows.map((row) => row.entry_json === null)).toEqual([false, true]);
  });
});

describe("标已读", () => {
  it("游标只前进；重报同一 seq 不写事件", () => {
    const store = storage();
    applyGroupMembership(store, membership(), NOW);
    const channelId = "ch_01K00000000000000000000001";
    const first = markGroupChannelRead(
      store,
      { groupId: "grp_01K00000000000000000000001", channelId, seq: 50 },
      NOW + 1,
    );
    expect(first.reads[0]?.readSeq).toBe(50);
    const second = markGroupChannelRead(
      store,
      { groupId: "grp_01K00000000000000000000001", channelId, seq: 60 },
      NOW + 2,
    );
    expect(second.reads[0]?.readSeq).toBe(60);
    const events = store.sql.exec("SELECT COUNT(*) AS n FROM inbox_group_log").one()["n"];
    markGroupChannelRead(
      store,
      { groupId: "grp_01K00000000000000000000001", channelId, seq: 60 },
      NOW + 3,
    );
    expect(store.sql.exec("SELECT COUNT(*) AS n FROM inbox_group_log").one()["n"]).toBe(events);
    // 回退不生效。
    const back = markGroupChannelRead(
      store,
      { groupId: "grp_01K00000000000000000000001", channelId, seq: 10 },
      NOW + 4,
    );
    expect(back.reads[0]?.readSeq).toBe(60);
  });

  it("不是成员的群 → NOT_FOUND", () => {
    const store = storage();
    expect(() =>
      markGroupChannelRead(
        store,
        { groupId: "grp_01K00000000000000000000009", channelId: "ch_x", seq: 1 },
        NOW,
      ),
    ).toThrowError(GroupInboxActionError);
  });
});

describe("置顶与通知级别", () => {
  it("群与私信共用 5 个置顶上限", () => {
    const store = storage();
    for (let index = 0; index < DM_PIN_LIMIT - 1; index += 1)
      applyInboxUpdate(store, dmUpdate(index), NOW + index);
    for (let index = 0; index < DM_PIN_LIMIT - 1; index += 1)
      setInboxPinnedTest(store, `dm_${index}`);
    applyGroupMembership(store, membership(), NOW);
    // 4 个私信 + 1 个群 = 满 5；第二个群就超了。
    expect(
      setGroupPinned(store, {
        groupId: "grp_01K00000000000000000000001",
        pinned: true,
        now: new Date(NOW).toISOString(),
        nowMs: NOW,
      }).pinnedAt,
    ).not.toBeNull();
    applyGroupMembership(store, membership({ groupId: "grp_01K00000000000000000000002" }), NOW);
    expect(() =>
      setGroupPinned(store, {
        groupId: "grp_01K00000000000000000000002",
        pinned: true,
        now: new Date(NOW).toISOString(),
        nowMs: NOW,
      }),
    ).toThrowError(GroupInboxActionError);
  });

  it("公开群只能 mentions / none；私密群可以 all", () => {
    const store = storage();
    applyGroupMembership(store, membership(), NOW);
    expect(() =>
      setGroupNotify(store, {
        groupId: "grp_01K00000000000000000000001",
        notify: "all",
        nowMs: NOW,
      }),
    ).toThrowError(GroupInboxActionError);
    expect(
      setGroupNotify(store, {
        groupId: "grp_01K00000000000000000000001",
        notify: "none",
        nowMs: NOW,
      }).notify,
    ).toBe("none");
    applyGroupMembership(
      store,
      membership({ groupId: "grp_01K00000000000000000000003", visibility: "private" }),
      NOW,
    );
    expect(
      setGroupNotify(store, {
        groupId: "grp_01K00000000000000000000003",
        notify: "all",
        nowMs: NOW,
      }).notify,
    ).toBe("all");
  });
});

function setInboxPinnedTest(store: ChannelStorage, conversationId: string) {
  // 直接写库：置顶行为本身归 inboxActions.test，本文件只关心跨两类条目的上限。
  store.sql.exec(
    "UPDATE inbox_entries SET pinned_at = ? WHERE conversation_id = ?",
    new Date(NOW).toISOString(),
    conversationId,
  );
}
