// 群条目的读模型派生（ADR-0281 §4 / §5，SIGLA-2290）：未读 = Σ(lastSeq − read_seq)，排序键按通知级别。
import { describe, expect, it } from "vitest";

import type {
  GroupHeadView,
  GroupInboxEntryView,
  GroupInboxMentionView,
} from "../value-objects/groupInboxProtocol";
import {
  groupActivityAt,
  groupChannelUnreads,
  groupEffectiveNotify,
  groupMentionCount,
  groupMentionPushDue,
  groupUnreadCount,
  lastReadChannelId,
} from "./groupInboxView";

const JOINED = "2026-11-10T00:00:00.000Z";
const READ = "2026-11-10T01:00:00.000Z";
const LATEST = "2026-11-10T02:00:00.000Z";

function head(overrides: Partial<GroupHeadView> = {}): GroupHeadView {
  return {
    groupId: "grp_1",
    name: "BTC",
    visibility: "public",
    archived: false,
    myRole: "member",
    channels: [
      { channelId: "ch_1", audience: "members", lastSeq: 10, lastMessageAt: LATEST },
      { channelId: "ch_2", audience: "members", lastSeq: 3, lastMessageAt: READ },
    ],
    latest: { channelId: "ch_1", seq: 10, senderId: "u2", preview: "hi", at: LATEST },
    ...overrides,
  };
}

function entry(overrides: Partial<GroupInboxEntryView> = {}): GroupInboxEntryView {
  return {
    groupId: "grp_1",
    name: "BTC",
    role: "member",
    visibility: "public",
    joinedAt: JOINED,
    archivedAt: null,
    notify: "mentions",
    pinnedAt: null,
    reads: [
      { channelId: "ch_1", readSeq: 7 },
      { channelId: "ch_2", readSeq: 3 },
    ],
    lastReadAt: READ,
    mutedUntil: null,
    mentions: [],
    lastMentionAt: null,
    version: 1,
    rev: 1,
    ...overrides,
  };
}

describe("groupUnreadCount", () => {
  it("Σ(频道 lastSeq − 我的 read_seq)，下限 0；归档群不计", () => {
    expect(groupUnreadCount(entry(), head())).toBe(3);
    expect(groupUnreadCount(entry(), null)).toBe(0);
    expect(groupUnreadCount(entry({ archivedAt: LATEST }), head())).toBe(0);
  });
});

describe("groupActivityAt", () => {
  it("mentions：热门群新消息不改变排序（只看我读到哪 / 加入时间）", () => {
    expect(groupActivityAt(entry(), head())).toBe(READ);
    expect(groupActivityAt(entry({ lastReadAt: null }), head())).toBe(JOINED);
  });

  it("all：跟群里最新一条消息的时刻", () => {
    expect(groupActivityAt(entry({ notify: "all" }), head())).toBe(LATEST);
  });
});

describe("lastReadChannelId", () => {
  it("回最近读过的频道（没读过 = null）", () => {
    expect(lastReadChannelId(entry())).toBe("ch_1");
    expect(
      lastReadChannelId(
        entry({
          reads: [
            { channelId: "ch_1", readSeq: 0 },
            { channelId: "ch_2", readSeq: 4 },
          ],
        }),
      ),
    ).toBe("ch_2");
    expect(lastReadChannelId(entry({ reads: [] }))).toBeNull();
  });
});

const MENTION_AT = "2026-11-10T03:00:00.000Z";
const NOW = Date.parse("2026-11-10T04:00:00.000Z");

describe("提及与通知级别（SIGLA-2293）", () => {
  const mention = {
    channelId: "ch_1",
    seq: 9,
    messageId: "m9",
    senderId: "u2",
    kind: "mention" as const,
    preview: "@me hi",
    at: MENTION_AT,
  };

  it("@ 数 = 条目里未读提及的条数；归档群不计", () => {
    expect(groupMentionCount(entry({ mentions: [mention] }))).toBe(1);
    expect(groupMentionCount(entry())).toBe(0);
    expect(groupMentionCount(entry({ mentions: [mention], archivedAt: READ }))).toBe(0);
  });

  it("排序键：mentions 档取 max（读、被 @、加入）", () => {
    expect(groupActivityAt(entry({ lastMentionAt: MENTION_AT }), head())).toBe(MENTION_AT);
    expect(groupActivityAt(entry({ lastMentionAt: JOINED }), head())).toBe(READ);
  });

  it("限时静音到期前按 none，到期后恢复", () => {
    const muted = entry({ mutedUntil: "2026-11-10T05:00:00.000Z" });
    expect(groupEffectiveNotify(muted, NOW)).toBe("none");
    expect(groupEffectiveNotify(muted, Date.parse("2026-11-10T05:00:00.001Z"))).toBe("mentions");
    expect(groupEffectiveNotify(entry({ notify: "all" }), NOW)).toBe("all");
  });

  it.each([
    ["mentions 档未读提及 → 推", entry(), 9, true],
    ["all 档 → 推", entry({ notify: "all" }), 9, true],
    ["none 档 → 不推", entry({ notify: "none" }), 9, false],
    ["限时静音中 → 不推", entry({ mutedUntil: "2026-11-10T05:00:00.000Z" }), 9, false],
    ["静音已过期 → 推", entry({ mutedUntil: "2026-11-10T03:59:00.000Z" }), 9, true],
    ["已归档 → 不推", entry({ archivedAt: READ }), 9, false],
    ["已读过（游标追上）→ 不推", entry(), 7, false],
  ])("%s", (_, target, seq, expected) => {
    expect(groupMentionPushDue(target, { channelId: "ch_1", seq }, NOW)).toBe(expected);
  });
});

describe("groupChannelUnreads（SIGLA-2329 逐频道未读）", () => {
  const mention = (channelId: string, seq: number): GroupInboxMentionView => ({
    channelId,
    seq,
    messageId: `m${seq}`,
    senderId: "u2",
    kind: "mention",
    preview: null,
    at: LATEST,
  });

  it("每个频道 lastSeq − 本频道游标、@ 数按频道分，顺序跟随传入频道", () => {
    const result = groupChannelUnreads(
      entry({ mentions: [mention("ch_1", 9), mention("ch_1", 10), mention("ch_3", 2)] }),
      [
        { channelId: "ch_2", lastSeq: 5 },
        { channelId: "ch_1", lastSeq: 10 },
        { channelId: "ch_3", lastSeq: 4 },
      ],
    );
    expect(result).toEqual([
      { channelId: "ch_2", unreadCount: 2, mentionCount: 0 },
      { channelId: "ch_1", unreadCount: 3, mentionCount: 2 },
      // 加入后新建的频道没有游标：从 0 起算（新频道内容都算新）。
      { channelId: "ch_3", unreadCount: 4, mentionCount: 1 },
    ]);
  });

  it("游标领先（本地刚读、群头还旧）下限 0", () => {
    expect(groupChannelUnreads(entry(), [{ channelId: "ch_1", lastSeq: 5 }])).toEqual([
      { channelId: "ch_1", unreadCount: 0, mentionCount: 0 },
    ]);
  });

  it("没有条目 / 邀请态 / 归档群全 0", () => {
    const channels = [{ channelId: "ch_1", lastSeq: 10 }];
    const zero = [{ channelId: "ch_1", unreadCount: 0, mentionCount: 0 }];
    expect(groupChannelUnreads(null, channels)).toEqual(zero);
    expect(groupChannelUnreads(entry({ state: "invited" }), channels)).toEqual(zero);
    expect(groupChannelUnreads(entry({ archivedAt: LATEST }), channels)).toEqual(zero);
  });
});
