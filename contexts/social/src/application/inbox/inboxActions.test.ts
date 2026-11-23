// 收件箱列表操作的纯用例（SIGLA-2140）：置顶上限 5 在存储层判定；静音时长映射到截止时刻。
import { describe, expect, it } from "vitest";

import {
  DM_MUTE_FOREVER_UNTIL,
  DM_PIN_LIMIT,
  type ConversationInboxUpdate,
} from "../../domain/value-objects/dmProtocol";
import { INBOX_SCHEMA_MIGRATIONS } from "../../infrastructure/sqlite/inbox/inboxMigrations";
import { migrateChannelSchema } from "../../infrastructure/sqlite/migrate";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";
import { createNodeSqliteStorage } from "../../testing/nodeSqliteStorage";
import { InboxActionError, mutedUntilOf, setInboxMuted, setInboxPinned } from "./inboxActions";
import { applyInboxUpdate } from "./inboxProjection";

const NOW = Date.parse("2026-11-09T00:00:00.000Z");

function storageWithEntries(count: number): ChannelStorage {
  const storage = createNodeSqliteStorage();
  migrateChannelSchema(storage, INBOX_SCHEMA_MIGRATIONS, () => new Date(NOW));
  for (let index = 0; index < count; index += 1) {
    const update: ConversationInboxUpdate = {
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
    applyInboxUpdate(storage, update, NOW + index);
  }
  return storage;
}

describe("置顶", () => {
  it("前 5 个可以置顶，第 6 个返回 PIN_LIMIT；取消一个后可再置顶", () => {
    const storage = storageWithEntries(DM_PIN_LIMIT + 1);
    for (let index = 0; index < DM_PIN_LIMIT; index += 1)
      setInboxPinned(storage, {
        conversationId: `dm_${index}`,
        pinned: true,
        now: new Date(NOW + index).toISOString(),
        nowMs: NOW + index,
      });
    expect(() =>
      setInboxPinned(storage, {
        conversationId: `dm_${DM_PIN_LIMIT}`,
        pinned: true,
        now: new Date(NOW).toISOString(),
        nowMs: NOW,
      }),
    ).toThrowError(InboxActionError);
    setInboxPinned(storage, {
      conversationId: "dm_0",
      pinned: false,
      now: new Date(NOW).toISOString(),
      nowMs: NOW,
    });
    expect(
      setInboxPinned(storage, {
        conversationId: `dm_${DM_PIN_LIMIT}`,
        pinned: true,
        now: new Date(NOW).toISOString(),
        nowMs: NOW,
      }).pinnedAt,
    ).not.toBeNull();
  });
});

describe("静音", () => {
  it("1h / 8h 按当前时刻算，forever 用极大值，null = 取消", () => {
    expect(mutedUntilOf("1h", NOW)).toBe(new Date(NOW + 3_600_000).toISOString());
    expect(mutedUntilOf("8h", NOW)).toBe(new Date(NOW + 28_800_000).toISOString());
    expect(mutedUntilOf("forever", NOW)).toBe(DM_MUTE_FOREVER_UNTIL);
    expect(mutedUntilOf(null, NOW)).toBeNull();
  });

  it("写进行并可取消", () => {
    const storage = storageWithEntries(1);
    expect(
      setInboxMuted(storage, { conversationId: "dm_0", duration: "1h", nowMs: NOW }).mutedUntil,
    ).not.toBeNull();
    expect(
      setInboxMuted(storage, { conversationId: "dm_0", duration: null, nowMs: NOW }).mutedUntil,
    ).toBeNull();
  });
});
