import { describe, expect, it } from "vitest";

import {
  conversationBadgeCount,
  conversationUnreadHint,
  conversationUnreadLabel,
  mergeConversationSources,
  sortConversationSummaries,
  type ConversationSummary,
} from "./conversationSummary";

function summary(
  source: ConversationSummary["source"],
  id: string,
  patch: Partial<ConversationSummary> = {},
): ConversationSummary {
  return {
    source,
    id,
    title: id,
    avatar: { kind: "preset", key: "a" },
    lastMessageAt: null,
    activityAt: null,
    preview: null,
    unreadCount: 0,
    mentionCount: 0,
    pinnedAt: null,
    notify: "all",
    folder: "primary",
    state: "active",
    ...patch,
  };
}

const ids = (list: readonly ConversationSummary[]) =>
  list.map((item) => `${item.source}:${item.id}`);

describe("sortConversationSummaries（pinnedAt DESC, activityAt DESC）", () => {
  it("置顶的在前（新置顶在上），其余按 activityAt，没有 activity 的在最后", () => {
    const sorted = sortConversationSummaries([
      summary("bot", "b-old", { activityAt: "2026-11-01T08:00:00.000Z" }),
      summary("dm", "d-none"),
      summary("group", "g-new", {
        lastMessageAt: "2026-11-09T08:00:00.000Z",
        activityAt: "2026-11-03T08:00:00.000Z",
      }),
      summary("dm", "d-pin-old", {
        pinnedAt: "2026-10-01T00:00:00.000Z",
        activityAt: "2026-11-03T09:00:00.000Z",
      }),
      summary("bot", "b-pin-new", { pinnedAt: "2026-10-02T00:00:00.000Z" }),
    ]);
    expect(ids(sorted)).toEqual([
      "bot:b-pin-new",
      "dm:d-pin-old",
      "group:g-new",
      "bot:b-old",
      "dm:d-none",
    ]);
  });

  it("按 activityAt 而不是 lastMessageAt 排（热门群的最新消息不抬高位置）", () => {
    const sorted = sortConversationSummaries([
      summary("group", "hot", {
        lastMessageAt: "2026-11-10T08:00:00.000Z",
        activityAt: "2026-11-01T08:00:00.000Z",
      }),
      summary("dm", "quiet", {
        lastMessageAt: "2026-11-02T08:00:00.000Z",
        activityAt: "2026-11-05T08:00:00.000Z",
      }),
    ]);
    expect(ids(sorted)).toEqual(["dm:quiet", "group:hot"]);
  });

  it("同刻按来源 / id 稳定排，两壳结果一致；不改入参", () => {
    const at = "2026-11-03T08:00:00.000Z";
    const input = [
      summary("dm", "x", { activityAt: at }),
      summary("bot", "y", { activityAt: at }),
      summary("bot", "a", { activityAt: at }),
    ];
    expect(ids(sortConversationSummaries(input))).toEqual(["bot:a", "bot:y", "dm:x"]);
    expect(ids(input)).toEqual(["dm:x", "bot:y", "bot:a"]);
  });

  it("通知级别与未读数不影响顺序（只影响角标 / 列表样式）", () => {
    const sorted = sortConversationSummaries([
      summary("bot", "quiet", { notify: "none", activityAt: "2026-11-03T08:00:00.000Z" }),
      summary("bot", "loud", {
        notify: "all",
        unreadCount: 9,
        activityAt: "2026-11-02T08:00:00.000Z",
      }),
    ]);
    expect(ids(sorted)).toEqual(["bot:quiet", "bot:loud"]);
  });
});

describe("mergeConversationSources（两壳的 useConversationList 共用）", () => {
  it("拼接多条流后排序；任一来源加载中即加载中；不改入参", () => {
    const bot = {
      summaries: [summary("bot", "b", { activityAt: "2026-11-01T00:00:00.000Z" })],
      isLoading: false,
    };
    const social = {
      summaries: [summary("dm", "d", { pinnedAt: "2026-10-01T00:00:00.000Z" })],
      isLoading: true,
    };
    const merged = mergeConversationSources([bot, social]);
    expect(ids(merged.conversations)).toEqual(["dm:d", "bot:b"]);
    expect(merged.isLoading).toBe(true);
    expect(bot.summaries).toHaveLength(1);
    expect(mergeConversationSources([]).conversations).toEqual([]);
    expect(mergeConversationSources([{ ...social, isLoading: false }]).isLoading).toBe(false);
  });
});

describe("conversationBadgeCount（Chats tab 与 App 图标角标同一个数）", () => {
  const cases: {
    readonly name: string;
    readonly conversations: readonly ConversationSummary[];
    readonly expected: number;
  }[] = [
    { name: "空列表", conversations: [], expected: 0 },
    {
      name: "all 计未读数",
      conversations: [
        summary("dm", "a", { unreadCount: 2 }),
        summary("bot", "b", { unreadCount: 1 }),
        summary("group", "g", { unreadCount: 40 }),
      ],
      expected: 43,
    },
    {
      name: "mentions 只计 @ 数，未读数不进角标",
      conversations: [
        summary("group", "g1", { notify: "mentions", unreadCount: 40, mentionCount: 3 }),
        summary("group", "g2", { notify: "mentions", unreadCount: 12 }),
      ],
      expected: 3,
    },
    {
      name: "none 计 0，@ 数也不进角标",
      conversations: [
        summary("dm", "m", { notify: "none", unreadCount: 4 }),
        summary("group", "g", { notify: "none", unreadCount: 40, mentionCount: 5 }),
      ],
      expected: 0,
    },
    {
      name: "三种通知级别混排",
      conversations: [
        summary("dm", "a", { unreadCount: 2 }),
        summary("group", "g", { notify: "mentions", unreadCount: 40, mentionCount: 3 }),
        summary("bot", "b", { notify: "none", unreadCount: 1 }),
      ],
      expected: 5,
    },
    {
      name: "请求 / 垃圾格不计（不管哪一档通知级别）",
      conversations: [
        summary("dm", "r", { unreadCount: 5, folder: "requests" }),
        summary("dm", "s", { unreadCount: 7, folder: "spam" }),
        summary("group", "invite", { notify: "mentions", mentionCount: 2, folder: "requests" }),
      ],
      expected: 0,
    },
  ];

  for (const { name, conversations, expected } of cases)
    it(name, () => expect(conversationBadgeCount(conversations)).toBe(expected));
});

describe("conversationUnreadHint（列表行三种未读样式，ADR-0281 §6）", () => {
  const cases: {
    readonly name: string;
    readonly summary: ConversationSummary;
    readonly expected: ReturnType<typeof conversationUnreadHint>;
  }[] = [
    {
      name: "all + 未读 → 数字",
      summary: summary("dm", "a", { unreadCount: 3 }),
      expected: { kind: "count", count: 3 },
    },
    { name: "all + 无未读 → 不显示", summary: summary("dm", "a"), expected: { kind: "none" } },
    {
      name: "all 不显示 @ 数（角标是未读总数）",
      summary: summary("group", "g", { unreadCount: 40, mentionCount: 3 }),
      expected: { kind: "count", count: 40 },
    },
    {
      name: "mentions + 有 @ → @ 数",
      summary: summary("group", "g", { notify: "mentions", unreadCount: 40, mentionCount: 3 }),
      expected: { kind: "mentions", count: 3 },
    },
    {
      name: "mentions + 只有未读 → 点",
      summary: summary("group", "g", { notify: "mentions", unreadCount: 40 }),
      expected: { kind: "dot" },
    },
    {
      name: "mentions + 无未读 → 不显示",
      summary: summary("dm", "a", { notify: "mentions" }),
      expected: { kind: "none" },
    },
    {
      name: "none + 有 @ → 仍显示 @ 数",
      summary: summary("group", "g", { notify: "none", unreadCount: 40, mentionCount: 2 }),
      expected: { kind: "mentions", count: 2 },
    },
    {
      name: "none + 只有未读 → 不显示",
      summary: summary("dm", "a", { notify: "none", unreadCount: 9 }),
      expected: { kind: "none" },
    },
  ];

  for (const { name, summary: item, expected } of cases)
    it(name, () => expect(conversationUnreadHint(item)).toEqual(expected));

  it("只看通知级别 / 未读 / @ 数三个字段，条目其余部分不参与", () => {
    const hint = conversationUnreadHint({ notify: "mentions", unreadCount: 0, mentionCount: 1 });
    expect(hint).toEqual({ kind: "mentions", count: 1 });
  });
});

describe("conversationUnreadLabel（角标文字，SIGLA-2332）", () => {
  it("数字档照写，超过 99 写 99+", () => {
    expect(conversationUnreadLabel({ kind: "count", count: 7 })).toBe("7");
    expect(conversationUnreadLabel({ kind: "count", count: 99 })).toBe("99");
    expect(conversationUnreadLabel({ kind: "count", count: 128 })).toBe("99+");
  });
  it("@ 档带 @ 前缀，同一上限", () => {
    expect(conversationUnreadLabel({ kind: "mentions", count: 2 })).toBe("@2");
    expect(conversationUnreadLabel({ kind: "mentions", count: 120 })).toBe("@99+");
  });
  it("点 / 不显示没有文字", () => {
    expect(conversationUnreadLabel({ kind: "dot" })).toBeNull();
    expect(conversationUnreadLabel({ kind: "none" })).toBeNull();
  });
});
