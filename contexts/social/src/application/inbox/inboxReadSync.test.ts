// 私信推送规则与已读同步队列（SIGLA-2143）：排不排推送、到点还发不发、角标口径、已读同步的尾部合并。
import { describe, expect, it } from "vitest";

import {
  dmPushStillDue,
  inboxBadgeCount,
  planDmPush,
  readAdvanced,
} from "../../domain/dm/dmPushPolicy";
import {
  DM_MUTE_FOREVER_UNTIL,
  type ConversationInboxUpdate,
  type InboxEntryView,
} from "../../domain/value-objects/dmProtocol";
import { INBOX_SCHEMA_MIGRATIONS } from "../../infrastructure/sqlite/inbox/inboxMigrations";
import { migrateChannelSchema } from "../../infrastructure/sqlite/migrate";
import { createNodeSqliteStorage } from "../../testing/nodeSqliteStorage";
import { markInboxReadSyncQueued, noteInboxRead, takeInboxReadSync } from "./inboxReadSync";

const NOW = Date.parse("2026-11-09T00:00:00.000Z");
const ME = "me";
const PEER = "peer";

function update(overrides: Partial<ConversationInboxUpdate> = {}): ConversationInboxUpdate {
  return {
    conversationId: "dm_a",
    kind: "dm",
    peerId: PEER,
    version: 2,
    lastSeq: 2,
    lastMessageId: "m2",
    lastSenderId: PEER,
    preview: "hi",
    lastMessageAt: new Date(NOW).toISOString(),
    lastMessageUnsent: false,
    readSeq: 1,
    unreadCount: 1,
    folder: "primary",
    requestSignal: null,
    ...overrides,
  };
}

function entry(overrides: Partial<InboxEntryView> = {}): InboxEntryView {
  return {
    ...update(),
    pinnedAt: null,
    mutedUntil: null,
    hiddenAt: null,
    rev: 1,
    ...overrides,
  };
}

describe("planDmPush", () => {
  it("对方发来的新消息：primary 推 dm，请求箱推 dm_request，垃圾格不推", () => {
    expect(planDmPush(null, update(), ME, NOW)).toEqual({ kind: "dm", seq: 2 });
    expect(planDmPush(null, update({ folder: "requests" }), ME, NOW)).toEqual({
      kind: "dm_request",
      seq: 2,
    });
    expect(planDmPush(null, update({ folder: "spam" }), ME, NOW)).toBeNull();
  });

  it("自己发的 / 编辑撤回等不推进 lastSeq 的 / 已读到的 / 撤回的不推", () => {
    expect(planDmPush(null, update({ lastSenderId: ME }), ME, NOW)).toBeNull();
    expect(planDmPush(entry({ lastSeq: 2 }), update({ version: 3 }), ME, NOW)).toBeNull();
    expect(planDmPush(null, update({ readSeq: 2 }), ME, NOW)).toBeNull();
    expect(planDmPush(null, update({ lastMessageUnsent: true }), ME, NOW)).toBeNull();
  });

  it("静音中不推，静音到期后照推；隐藏的不推", () => {
    const muted = entry({ lastSeq: 1, mutedUntil: DM_MUTE_FOREVER_UNTIL });
    expect(planDmPush(muted, update(), ME, NOW)).toBeNull();
    const expired = entry({ lastSeq: 1, mutedUntil: new Date(NOW - 1).toISOString() });
    expect(planDmPush(expired, update(), ME, NOW)).toEqual({ kind: "dm", seq: 2 });
    expect(planDmPush(entry({ lastSeq: 1, hiddenAt: "x" }), update(), ME, NOW)).toBeNull();
  });
});

describe("dmPushStillDue", () => {
  const intent = { kind: "dm", seq: 2 } as const;
  it("到点时还没读 → 发；窗口里又来了新消息 → 照发（推最新那条）", () => {
    expect(dmPushStillDue(entry(), intent, NOW)).toBe(true);
    expect(dmPushStillDue(entry({ lastSeq: 3 }), intent, NOW)).toBe(true);
  });
  it("读到最新 / 静音 / 请求被接受（分区变了）→ 不发", () => {
    expect(dmPushStillDue(entry({ readSeq: 2 }), intent, NOW)).toBe(false);
    expect(dmPushStillDue(entry({ lastSeq: 3, readSeq: 3 }), intent, NOW)).toBe(false);
    expect(dmPushStillDue(entry({ mutedUntil: DM_MUTE_FOREVER_UNTIL }), intent, NOW)).toBe(false);
    expect(dmPushStillDue(entry({ folder: "primary" }), { kind: "dm_request", seq: 2 }, NOW)).toBe(
      false,
    );
    expect(dmPushStillDue(null, intent, NOW)).toBe(false);
  });
});

describe("inboxBadgeCount", () => {
  it("只算 primary、未静音、未隐藏的未读", () => {
    expect(
      inboxBadgeCount(
        [
          entry({ conversationId: "a", unreadCount: 2 }),
          entry({ conversationId: "b", unreadCount: 3, folder: "requests" }),
          entry({ conversationId: "c", unreadCount: 4, mutedUntil: DM_MUTE_FOREVER_UNTIL }),
          entry({ conversationId: "d", unreadCount: 5, hiddenAt: "x" }),
          entry({
            conversationId: "e",
            unreadCount: 1,
            mutedUntil: new Date(NOW - 1).toISOString(),
          }),
        ],
        NOW,
      ),
    ).toBe(3);
  });
});

describe("已读同步：每 30 秒最多一条、尾部合并", () => {
  function storage() {
    const store = createNodeSqliteStorage();
    migrateChannelSchema(store, INBOX_SCHEMA_MIGRATIONS, () => new Date(NOW));
    return store;
  }

  it("readAdvanced 只在已读位置前进时为真", () => {
    expect(readAdvanced(entry({ readSeq: 1 }), update({ readSeq: 2 }))).toBe(true);
    expect(readAdvanced(entry({ readSeq: 2 }), update({ readSeq: 2 }))).toBe(false);
    expect(readAdvanced(null, update({ readSeq: 2 }))).toBe(false);
  });

  it("安静时立即排；在途期间的已读只记行；取走后下一次延到窗口结束", () => {
    const store = storage();
    expect(noteInboxRead(store, "dm_a", NOW)).toBe(0);
    markInboxReadSyncQueued(store, NOW);
    expect(noteInboxRead(store, "dm_b", NOW + 1_000)).toBeNull();
    expect(noteInboxRead(store, "dm_a", NOW + 2_000)).toBeNull();
    expect(takeInboxReadSync(store, NOW + 3_000)).toEqual(["dm_a", "dm_b"]);
    expect(takeInboxReadSync(store, NOW + 3_500)).toEqual([]);
    expect(noteInboxRead(store, "dm_c", NOW + 13_500)).toBe(20);
  });

  it("在途超过 5 分钟没被取走（Queue 丢了）→ 下一次已读重新排", () => {
    const store = storage();
    expect(noteInboxRead(store, "dm_a", NOW)).toBe(0);
    markInboxReadSyncQueued(store, NOW);
    expect(noteInboxRead(store, "dm_a", NOW + 5 * 60_000)).toBe(0);
  });
});
