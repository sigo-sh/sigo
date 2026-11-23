// 「最近看过」纯逻辑（SIGLA-2105）：最多 10 条、按 userId 或地址去重、最近在前、解析容错。
import { describe, expect, it } from "vitest";

import {
  mergeRecentTrader,
  parseRecentTraders,
  RECENT_TRADERS_LIMIT,
  type RecentTrader,
  type RecentTraderAvatar,
} from "./recentTraders";

const AVATAR: RecentTraderAvatar = { kind: "preset", id: "default" };
const ADDRESS_A = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";

function entry(overrides: Partial<RecentTrader>): RecentTrader {
  return {
    userId: null,
    address: null,
    username: null,
    displayName: null,
    leaderboardName: null,
    avatar: null,
    ...overrides,
  };
}

describe("mergeRecentTrader", () => {
  it("最近看过的排最前，最多保留 10 条", () => {
    let list: readonly RecentTrader[] = [];
    for (let index = 0; index < RECENT_TRADERS_LIMIT + 3; index += 1) {
      list = mergeRecentTrader(
        list,
        entry({ address: "0x" + index.toString(16).padStart(2, "0").repeat(20) }),
      );
    }
    expect(list).toHaveLength(RECENT_TRADERS_LIMIT);
    expect(list[0]?.address).toBe("0x" + "0c".repeat(20));
  });

  it("按地址去重：匿名地址再次进入只更新不新增", () => {
    const list = mergeRecentTrader(
      mergeRecentTrader([], entry({ address: ADDRESS_A })),
      entry({ address: ADDRESS_A.toUpperCase() }),
    );
    expect(list).toHaveLength(1);
    expect(list[0]?.address).toBe(ADDRESS_A);
  });

  it("按 userId 去重；匿名地址升级成 Sigla 身份时合并成一条并保留地址", () => {
    const list = mergeRecentTrader(
      mergeRecentTrader([], entry({ address: ADDRESS_A })),
      entry({ userId: "u1", address: ADDRESS_A, username: "leo", avatar: AVATAR }),
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      userId: "u1",
      address: ADDRESS_A,
      username: "leo",
      avatar: AVATAR,
    });
  });

  it("匿名快照不会把已有身份降级", () => {
    const list = mergeRecentTrader(
      mergeRecentTrader(
        [],
        entry({ userId: "u1", address: ADDRESS_A, username: "leo", avatar: AVATAR }),
      ),
      entry({ address: ADDRESS_A, leaderboardName: "whale" }),
    );
    expect(list[0]).toMatchObject({
      userId: "u1",
      username: "leo",
      avatar: AVATAR,
      leaderboardName: "whale",
    });
  });
});

describe("parseRecentTraders", () => {
  it("坏 JSON / 非数组 / 无身份条目一律丢掉，不整份清空", () => {
    expect(parseRecentTraders("not json")).toEqual([]);
    expect(parseRecentTraders('{"a":1}')).toEqual([]);
    expect(
      parseRecentTraders(
        JSON.stringify([
          { userId: null, address: null },
          { userId: "u1", address: ADDRESS_A },
          { userId: 42, address: "not-an-address" },
        ]),
      ),
    ).toEqual([entry({ userId: "u1", address: ADDRESS_A })]);
  });

  it("解析后仍遵守 10 条上限", () => {
    const raw = JSON.stringify(
      Array.from({ length: 20 }, (_, index) => ({
        userId: `u${index}`,
        address: "0x" + index.toString(16).padStart(2, "0").repeat(20),
      })),
    );
    expect(parseRecentTraders(raw)).toHaveLength(RECENT_TRADERS_LIMIT);
  });
});
