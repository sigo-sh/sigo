// Bot Leaderboard 读面（SIGLA-2109）：窗口 / 指标排序、隐私过滤、Sigla 身份叠加与上游失败。纯逻辑单测，榜单与反查都是替身。
import { describe, expect, it, vi } from "vitest";

import { parseLeaderboardStats, type LeaderboardRow } from "@sigla/leaderboard/server";
import type { TraderSearchUser } from "@sigla/users/server";

import {
  rankLeaderboardTraders,
  TRADER_LEADERBOARD_CANDIDATE_LIMIT,
} from "./traderLeaderboardRanking";

function row({
  address,
  name = null,
  accountValue = "100000",
  day = { pnl: "10", roi: "0.01", vlm: "100" },
  week = { pnl: "100", roi: "0.1", vlm: "1000" },
  month = { pnl: "1000", roi: "0.2", vlm: "10000" },
  allTime = { pnl: "5000", roi: "0.5", vlm: "50000" },
}: {
  readonly address: string;
  readonly name?: string | null;
  readonly accountValue?: string;
  readonly day?: { pnl: string; roi: string; vlm: string };
  readonly week?: { pnl: string; roi: string; vlm: string };
  readonly month?: { pnl: string; roi: string; vlm: string };
  readonly allTime?: { pnl: string; roi: string; vlm: string };
}): LeaderboardRow {
  return parseLeaderboardStats({
    leaderboardRows: [
      {
        ethAddress: address,
        displayName: name,
        accountValue,
        windowPerformances: [
          ["day", day],
          ["week", week],
          ["month", month],
          ["allTime", allTime],
        ],
      },
    ],
  })[0]!;
}

const USER: TraderSearchUser = {
  userId: "user-1",
  username: "whale",
  displayName: "Whale",
  avatar: { kind: "preset", id: "default" },
  followerCount: 12,
  walletAddress: "0x" + "ab".repeat(20),
};

function query(overrides: Partial<Parameters<typeof rankLeaderboardTraders>[0]> = {}) {
  return {
    network: "mainnet" as const,
    window: "week" as const,
    metric: "pnl" as const,
    limit: 5,
    ...overrides,
  };
}

function deps(
  rows: readonly LeaderboardRow[] | null,
  lookup: {
    readonly users?: ReadonlyMap<string, TraderSearchUser>;
    readonly hidden?: ReadonlySet<string>;
  } = {},
) {
  return {
    readLeaderboard: vi.fn(async () => rows),
    lookupAddresses: vi.fn(async (_addresses: readonly string[]) => ({
      users: lookup.users ?? new Map<string, TraderSearchUser>(),
      hidden: lookup.hidden ?? new Set<string>(),
    })),
  };
}

describe("rankLeaderboardTraders", () => {
  it("按窗口 + 指标降序；同值按榜单原始名次；只返回 limit 条且 rank 由下游按顺序生成", async () => {
    const rows = [
      row({ address: "0x" + "01".repeat(20), week: { pnl: "50", roi: "0.9", vlm: "1" } }),
      row({ address: "0x" + "02".repeat(20), week: { pnl: "100", roi: "0.1", vlm: "9" } }),
      row({ address: "0x" + "03".repeat(20), week: { pnl: "100", roi: "0.2", vlm: "3" } }),
    ];
    const ranked = await rankLeaderboardTraders(query({ limit: 2 }), deps(rows));
    expect(ranked?.map((entry) => entry.address)).toEqual([
      "0x" + "02".repeat(20),
      "0x" + "03".repeat(20),
    ]);
    // 同 pnl 时 sourceIndex 小者在前（02 的原始名次在 03 之前）。
    expect(ranked?.[0]?.pnl).toBe("100");
    expect(ranked?.[0]?.roi).toBe("0.1");
    expect(ranked?.[0]?.volume).toBe("9");
  });

  it("按 roi / volume 与窗口 day / allTime 取对应快照", async () => {
    const rows = [
      row({
        address: "0x" + "01".repeat(20),
        day: { pnl: "1", roi: "0.05", vlm: "10" },
        allTime: { pnl: "2", roi: "0.5", vlm: "20" },
      }),
      row({
        address: "0x" + "02".repeat(20),
        day: { pnl: "1", roi: "0.9", vlm: "30" },
        allTime: { pnl: "2", roi: "0.1", vlm: "99" },
      }),
    ];
    const byRoi = await rankLeaderboardTraders(query({ window: "day", metric: "roi" }), deps(rows));
    expect(byRoi?.map((entry) => entry.address)).toEqual([
      "0x" + "02".repeat(20),
      "0x" + "01".repeat(20),
    ]);
    const byVolume = await rankLeaderboardTraders(
      query({ window: "allTime", metric: "volume" }),
      deps(rows),
    );
    expect(byVolume?.map((entry) => entry.address)).toEqual([
      "0x" + "02".repeat(20),
      "0x" + "01".repeat(20),
    ]);
  });

  it("叠加公开交易表现的 Sigla 身份；discoverable = 0 的整行不出（隐私只在反查里判）", async () => {
    const first = "0x" + "01".repeat(20);
    const hidden = "0x" + "02".repeat(20);
    const anonymous = "0x" + "03".repeat(20);
    const rows = [
      row({ address: first, name: "whale-fund", week: { pnl: "300", roi: "1", vlm: "1" } }),
      row({ address: hidden, name: "private", week: { pnl: "200", roi: "1", vlm: "1" } }),
      row({ address: anonymous, name: null, week: { pnl: "100", roi: "1", vlm: "1" } }),
    ];
    const users = new Map([[first, USER]]);
    const ranked = await rankLeaderboardTraders(
      query(),
      deps(rows, { users, hidden: new Set([hidden]) }),
    );
    expect(ranked?.map((entry) => entry.address)).toEqual([first, anonymous]);
    expect(ranked?.[0]?.user).toEqual(USER);
    expect(ranked?.[0]?.leaderboardName).toBe("whale-fund");
    expect(ranked?.[1]?.user).toBeNull();
  });

  it("身份反查只查候选窗口（前 100），不全量扫榜单", async () => {
    const rows = Array.from({ length: 150 }, (_value, index) =>
      row({
        address: `0x${(index + 1).toString(16).padStart(40, "0")}`,
        week: { pnl: `${index}`, roi: "0", vlm: "0" },
      }),
    );
    const lookup = deps(rows);
    await rankLeaderboardTraders(query({ limit: 3 }), lookup);
    const candidates = lookup.lookupAddresses.mock.calls[0]?.[0] as string[];
    expect(candidates).toHaveLength(TRADER_LEADERBOARD_CANDIDATE_LIMIT);
    // 候选窗口 = 按 pnl 降序的前 100（最高的 149，不查最低的 0）。
    expect(candidates).toContain(rows[149]!.address);
    expect(candidates).not.toContain(rows[0]!.address);
  });

  it("上游榜单读失败 → null；不合法 limit → 抛错", async () => {
    expect(await rankLeaderboardTraders(query(), deps(null))).toBeNull();
    await expect(rankLeaderboardTraders(query({ limit: 0 }), deps([]))).rejects.toThrow(
      "invalid leaderboard limit",
    );
    await expect(rankLeaderboardTraders(query({ limit: 21 }), deps([]))).rejects.toThrow(
      "invalid leaderboard limit",
    );
  });
});
