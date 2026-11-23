import { describe, expect, it } from "vitest";

import type {
  GroupDirectoryResponse,
  GroupDiscoveryEntry,
  MarketGroupPreviewMessage,
  MarketGroupSummary,
} from "../value-objects/groupProtocol";
import {
  groupDirectoryViewOf,
  groupDiscoveryActivityOf,
  groupDiscoveryAvatarOf,
  groupDiscoveryJoined,
  groupDiscoveryOfficialChip,
  marketGroupPreviewRowsOf,
  marketGroupSummaryAvatarOf,
} from "./groupDiscoveryView";

function entry(overrides: Partial<GroupDiscoveryEntry>): GroupDiscoveryEntry {
  return {
    groupId: "g1",
    name: "BTC",
    origin: "asset",
    official: true,
    memberCount: 10,
    messages24h: 0,
    lastActiveAt: "2026-11-10T00:00:00.000Z",
    joined: false,
    groupKey: "asset:BTC",
    ...overrides,
  };
}

function summary(overrides: Partial<MarketGroupSummary>): MarketGroupSummary {
  return {
    market: "perp:BTC",
    state: "active",
    groupId: "g_btc",
    name: "BTC",
    origin: "asset",
    official: true,
    memberCount: 10,
    onlineCount: 0,
    ...overrides,
  };
}

const EMPTY_DIRECTORY: GroupDirectoryResponse = { official: [], hot: [], community: [] };

describe("目录 / 搜索行头像与标识（SIGLA-2319）", () => {
  it("自动群按群键画币种图标 + 官方角标；outcome 问题群画图表方块", () => {
    expect(groupDiscoveryAvatarOf(entry({}))).toEqual({
      avatar: { kind: "market", logo: { kind: "perp", coin: "BTC" }, label: "BTC" },
      official: true,
    });
    expect(
      groupDiscoveryAvatarOf(entry({ origin: "outcome", groupKey: "outcome:question:7" })).avatar,
    ).toEqual({ kind: "outcome" });
  });

  it("运营官方群 = 人群图标 + 角标 + Official 字样；自建群只有人群图标；自动群不出字样", () => {
    const ops = entry({ origin: "user", official: true, groupKey: null });
    expect(groupDiscoveryAvatarOf(ops)).toEqual({ avatar: { kind: "people" }, official: true });
    expect(groupDiscoveryOfficialChip(ops)).toBe(true);
    const own = entry({ origin: "user", official: false, groupKey: null });
    expect(groupDiscoveryAvatarOf(own)).toEqual({ avatar: { kind: "people" }, official: false });
    expect(groupDiscoveryOfficialChip(own)).toBe(false);
    expect(groupDiscoveryOfficialChip(entry({}))).toBe(false);
  });

  it("Joined：服务端标的或收件箱里已有的都算", () => {
    expect(groupDiscoveryJoined(entry({ joined: true }), new Set())).toBe(true);
    expect(groupDiscoveryJoined(entry({ joined: false }), new Set(["g1"]))).toBe(true);
    expect(groupDiscoveryJoined(entry({ joined: false }), new Set(["g2"]))).toBe(false);
  });

  it("旧服务端没有 groupKey → 人群图标", () => {
    const { groupKey: _omit, ...legacy } = entry({});
    expect(groupDiscoveryAvatarOf(legacy).avatar).toEqual({ kind: "people" });
  });

  it("我的市场按市场键画头像并挂响应的官方角标", () => {
    expect(marketGroupSummaryAvatarOf(summary({ market: "outcome:9", name: "Fed?" }))).toEqual({
      avatar: { kind: "outcome" },
      official: true,
    });
  });

  it("活跃度：近 24h 有消息给条数，为 0 给最后活跃时间", () => {
    expect(groupDiscoveryActivityOf(entry({ messages24h: 8 }))).toEqual({
      kind: "messages24h",
      count: 8,
    });
    expect(groupDiscoveryActivityOf(entry({ messages24h: 0 }))).toEqual({
      kind: "lastActive",
      at: "2026-11-10T00:00:00.000Z",
    });
  });
});

describe("群目录分区（ADR-0284 §5，SIGLA-2319）", () => {
  it("我的市场按在线数降序、虚群垫底，没有群的市场不出", () => {
    const view = groupDirectoryViewOf({
      myMarkets: ["perp:SOL", "perp:BTC", "perp:HYPE", "perp:X"],
      summaries: [
        summary({ market: "perp:SOL", state: "virtual", groupId: null, onlineCount: 0 }),
        summary({ market: "perp:BTC", groupId: "g_btc", onlineCount: 201 }),
        summary({ market: "perp:HYPE", groupId: "g_hype", onlineCount: 312 }),
        summary({ market: "perp:X", state: "none", groupId: null }),
      ],
      directory: EMPTY_DIRECTORY,
    });
    expect(view.myMarkets.map((row) => row.market)).toEqual(["perp:HYPE", "perp:BTC", "perp:SOL"]);
  });

  it("热门市场去掉已在我的市场出现的群", () => {
    const view = groupDirectoryViewOf({
      myMarkets: ["perp:BTC"],
      summaries: [summary({ groupId: "g_btc" })],
      directory: {
        ...EMPTY_DIRECTORY,
        hot: [entry({ groupId: "g_btc" }), entry({ groupId: "g_eth", name: "ETH" })],
      },
    });
    expect(view.hot.map((row) => row.groupId)).toEqual(["g_eth"]);
  });

  it("整页空态：目录读到且全空、且没有任何自选 / 持仓", () => {
    expect(
      groupDirectoryViewOf({ myMarkets: [], summaries: [], directory: EMPTY_DIRECTORY }).empty,
    ).toBe(true);
    // 目录还没读到：不出空态（等结果）。
    expect(groupDirectoryViewOf({ myMarkets: [], summaries: [], directory: null }).empty).toBe(
      false,
    );
    // 自选的市场都没有群（批量接口已回）：照样整页空态。
    expect(
      groupDirectoryViewOf({
        myMarkets: ["perp:X"],
        summaries: [summary({ market: "perp:X", state: "none", groupId: null })],
        directory: EMPTY_DIRECTORY,
      }).empty,
    ).toBe(true);
    // 有自选（批量接口还没回）：不出整页空态。
    expect(
      groupDirectoryViewOf({ myMarkets: ["perp:BTC"], summaries: [], directory: EMPTY_DIRECTORY })
        .empty,
    ).toBe(false);
    expect(
      groupDirectoryViewOf({
        myMarkets: [],
        summaries: [],
        directory: { ...EMPTY_DIRECTORY, community: [entry({ origin: "user" })] },
      }).empty,
    ).toBe(false);
  });
});

describe("嵌入预览消息行（ADR-0284 §1，SIGLA-2319）", () => {
  const message = (overrides: Partial<MarketGroupPreviewMessage>): MarketGroupPreviewMessage => ({
    seq: 1,
    senderId: "u1",
    role: null,
    body: "gm",
    hasImage: false,
    at: "2026-11-13T00:00:00.000Z",
    ...overrides,
  });

  it("我屏蔽的人折叠；纯图片给 Photo 占位；正文原样", () => {
    const rows = marketGroupPreviewRowsOf(
      [
        message({ seq: 1, senderId: "kai", role: "moderator", body: "Funding flipped" }),
        message({ seq: 2, senderId: "mia", body: null, hasImage: true }),
        message({ seq: 3, senderId: "blocked", body: "spam" }),
      ],
      new Set(["blocked"]),
    );
    expect(rows.map((row) => [row.seq, row.blocked, row.content])).toEqual([
      [1, false, { kind: "text", body: "Funding flipped" }],
      [2, false, { kind: "photo" }],
      [3, true, { kind: "text", body: "spam" }],
    ]);
    expect(rows[0]?.role).toBe("moderator");
  });

  it("没有正文也没有图片（卡片等）给空正文，不冒充 Photo", () => {
    expect(
      marketGroupPreviewRowsOf([message({ body: null, hasImage: false })], new Set())[0]?.content,
    ).toEqual({ kind: "text", body: "" });
  });

  it("旧服务端缺 messages → 空", () => {
    expect(marketGroupPreviewRowsOf(undefined, new Set())).toEqual([]);
  });
});
