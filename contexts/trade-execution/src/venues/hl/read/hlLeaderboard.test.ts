// `hl__get_leaderboard`（SIGLA-2109）× 用例层：不读 HL，只把 server 的榜单结果映射成模型行 + `hl.traders` 卡。
// 断言外部可观察的输出（参数校验、排名、卡片、第三方文本的 untrusted 包装、上游失败的结构化错误）。
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel/server";

import type { HlLeaderboardReader, HlLeaderboardTraderEntry } from "./hlLeaderboardReads";
import type { HlReaders } from "./hlReaders";
import { HlReadService } from "./HlReadService";

const OWNER = "0x00000000000000000000000000000000000000aa" as Address;

const TRADER_USER = {
  userId: "user-1",
  username: "leo",
  displayName: "Leo",
  avatar: { kind: "preset", id: "default" } as const,
};

const ENTRIES: readonly HlLeaderboardTraderEntry[] = [
  {
    address: "0x5117" + "0".repeat(36),
    leaderboardName: "Whale Fund",
    user: TRADER_USER,
    pnl: "1840000.00",
    roi: "0.0920",
    volume: "45000000.00",
    accountValue: "20000000.00",
  },
  {
    address: "0xe853" + "0".repeat(36),
    leaderboardName: null,
    user: null,
    pnl: "71233.00",
    roi: "0.0410",
    volume: "1200000.00",
    accountValue: "1800000.00",
  },
];

function service(leaderboard?: HlLeaderboardReader): HlReadService {
  return new HlReadService({} as HlReaders, {
    now: () => Date.parse("2026-11-08T08:00:00.000Z"),
    nonce: () => "test-nonce",
    ...(leaderboard === undefined ? {} : { leaderboard }),
  });
}

function reader(entries: readonly HlLeaderboardTraderEntry[] | null): HlLeaderboardReader {
  return { read: async () => entries };
}

async function run(input: unknown, leaderboard?: HlLeaderboardReader) {
  return service(leaderboard).run("hl__get_leaderboard", input, {
    owner: OWNER,
    network: "mainnet",
  });
}

describe("hl__get_leaderboard", () => {
  it("映射 server 的榜单：排名从 1 起、身份可选、逐字照抄十进制串；卡只带展示字段", async () => {
    const result = await run({ window: "week", metric: "pnl", limit: 2 }, reader(ENTRIES));
    expect(result).toMatchObject({
      errorCode: null,
      taintSources: [{ kind: "venue_text", connector: "hl", ref: "hl__get_leaderboard" }],
    });
    const out = result.output as Record<string, unknown>;
    expect(out).toMatchObject({
      connector: "hl",
      network: "mainnet",
      window: "week",
      metric: "pnl",
    });
    const rows = out["rows"] as Array<Record<string, unknown>>;
    expect(rows.map((row) => [row["rank"], row["pnlUsd"], row["roiPct"]])).toEqual([
      [1, "1840000.00", "0.0920"],
      [2, "71233.00", "0.0410"],
    ]);
    // 展示名 / 用户名是第三方文本：模型侧用 untrusted 包装并污染上下文（ADR-0220）。
    expect(rows[0]?.["leaderboardName"]).toContain("untrusted_content");
    expect(rows[0]?.["user"]).toMatchObject({ userId: "user-1" });
    expect(rows[1]?.["user"]).toBeNull();

    const cards = out["cards"] as Array<Record<string, unknown>>;
    expect(cards[0]).toMatchObject({ kind: "hl.traders", network: "mainnet", window: "week" });
    const cardRows = cards[0]?.["rows"] as Array<Record<string, unknown>>;
    expect(cardRows[0]).toMatchObject({
      rank: 1,
      address: ENTRIES[0]!.address,
      pnlUsd: "1840000.00",
      roiPct: "0.0920",
      user: { userId: "user-1", avatar: { kind: "preset", id: "default" } },
    });
    expect(cardRows[1]).toMatchObject({ rank: 2, user: null, leaderboardName: null });
  });

  it("缺省 window / metric / limit：month + pnl + 5 条", async () => {
    const read = async (query: { window: string; metric: string; limit: number }) => {
      expect(query).toMatchObject({ window: "month", metric: "pnl", limit: 5, network: "mainnet" });
      return ENTRIES;
    };
    const result = await run({}, { read });
    expect(result.errorCode).toBeNull();
    expect((result.output as Record<string, unknown>)["window"]).toBe("month");
  });

  it("不合法入参 → invalid_input，不读榜单", async () => {
    let called = 0;
    const leaderboard: HlLeaderboardReader = {
      read: async () => {
        called += 1;
        return ENTRIES;
      },
    };
    for (const input of [
      { window: "year" },
      { metric: "sharpe" },
      { limit: 0 },
      { limit: 21 },
      { coin: "ETH" },
    ]) {
      const result = await run(input, leaderboard);
      expect(result.output).toMatchObject({ error: "invalid_input" });
    }
    expect(called).toBe(0);
  });

  it("上游榜单读失败 / 没装配读端口 → connector_unavailable，不伪造空榜", async () => {
    expect((await run({}, reader(null))).output).toMatchObject({ error: "connector_unavailable" });
    expect((await run({})).output).toMatchObject({ error: "connector_unavailable" });
  });
});
