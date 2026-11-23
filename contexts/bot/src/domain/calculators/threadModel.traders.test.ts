// `hl.traders` 卡（SIGLA-2109）的线程解码：白名单字段重建、坏形状走兜底卡、卡片 key 去重。
import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { threadCardKey, threadCardsOf } from "@sigla/agent-tooling";

import { THREAD_CARDS } from "./__fixtures__/threadCardRegistry";

function botMessage(parts: unknown[]): UIMessage {
  return { id: "m", role: "assistant", parts } as UIMessage;
}

describe("hl.traders 卡片（SIGLA-2109）", () => {
  const traders = {
    kind: "hl.traders",
    network: "testnet",
    window: "week",
    metric: "pnl",
    rows: [
      {
        rank: 1,
        address: "0x" + "11".repeat(20),
        leaderboardName: "Whale Fund",
        user: {
          userId: "user-1",
          username: "leo",
          displayName: "Leo",
          avatar: { kind: "preset", id: "default" },
        },
        pnlUsd: "1840000.00",
        roiPct: "0.0920",
        volumeUsd: "45000000.00",
        accountValueUsd: "20000000.00",
      },
      {
        rank: 2,
        address: "0x" + "22".repeat(20),
        leaderboardName: null,
        user: null,
        pnlUsd: "71233.00",
        roiPct: "0.0410",
        volumeUsd: "1200000.00",
        accountValueUsd: "1800000.00",
      },
    ],
  };

  it("hl.traders 按 kind 解码（SIGLA-2109）：身份 / 头像 / 排名逐字段重建，坏形状走兜底卡", () => {
    const cards = threadCardsOf(
      botMessage([
        {
          type: "tool-hl__get_leaderboard",
          toolCallId: "c1",
          state: "output-available",
          input: {},
          output: {
            cards: [
              { ...traders, href: "https://evil.example" },
              { ...traders, window: "year" },
              { ...traders, rows: [{ ...traders.rows[0], rank: 0 }] },
              {
                ...traders,
                rows: [
                  {
                    ...traders.rows[0]!,
                    user: { ...traders.rows[0]!.user, avatar: { kind: "x" } },
                  },
                ],
              },
            ],
          },
        },
      ]),
      THREAD_CARDS,
    );
    expect(cards).toEqual([
      traders,
      { kind: "unknown", cardKind: "hl.traders", tool: "hl__get_leaderboard" },
    ]);
    expect(cards.slice(0, 1).map((card) => threadCardKey(card, THREAD_CARDS.kinds))).toEqual([
      `hl.traders:testnet:week:pnl:0x${"11".repeat(20)},0x${"22".repeat(20)}`,
    ]);
  });
});
