/**
 * 组级置灰判据（PRD D2 修订①）：**整组每一行都缺**某档时才置灰该列表头。
 *
 * 判据落壳（domain 不认识「组」），故闸只能长在这一层。⚠️ 这里测的是**判据**——「置灰只改文字色、
 * 列宽不变」那半条在 `GameRowSection.test.tsx`，而列宽本身 jsdom 量不了（那是 e2e 的活）。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { GamePredictionCardView } from "@sigla/prediction";

import { resolveDimmedOddsColumns } from "./gameOddsColumns";

/** 只带本判据读的两项（其余字段与「有没有这一档」无关）。 */
function row(columns: Pick<GamePredictionCardView, "spread" | "total">): GamePredictionCardView {
  return {
    kind: "game",
    eventId: "e",
    slug: "s",
    title: "t",
    imageUrl: null,
    volume: new BigNumber(0),
    endDateIso: null,
    live: false,
    ended: false,
    finished: false,
    startTimeIso: null,
    outcomes: [
      {
        title: "A",
        tokenId: "a",
        chance: new BigNumber(0.5),
        cents: new BigNumber(50),
        logoUrl: null,
        accent: null,
        score: null,
        record: null,
      },
      {
        title: "B",
        tokenId: "b",
        chance: new BigNumber(0.5),
        cents: new BigNumber(50),
        logoUrl: null,
        accent: null,
        score: null,
        record: null,
      },
    ],
    draw: null,
    gameNumber: null,
    leagueSlug: null,
    ...columns,
  };
}

const spread: GamePredictionCardView["spread"] = [
  {
    tokenId: "sp-a",
    title: "A",
    line: new BigNumber(-1.5),
    chance: new BigNumber(0.5),
    cents: new BigNumber(50),
  },
  {
    tokenId: "sp-b",
    title: "B",
    line: new BigNumber(1.5),
    chance: new BigNumber(0.5),
    cents: new BigNumber(50),
  },
];

const total: GamePredictionCardView["total"] = [
  {
    tokenId: "tt-o",
    side: "over",
    line: new BigNumber(8.5),
    chance: new BigNumber(0.5),
    cents: new BigNumber(50),
  },
  {
    tokenId: "tt-u",
    side: "under",
    line: new BigNumber(8.5),
    chance: new BigNumber(0.5),
    cents: new BigNumber(50),
  },
];

describe("resolveDimmedOddsColumns", () => {
  it("整组都缺该档 → 该列置灰（NFL 实测 29/30 行只有 moneyline，就是这个形态）", () => {
    expect(resolveDimmedOddsColumns([row({ spread: null, total: null })])).toEqual([
      "spread",
      "total",
    ]);
  });

  it("🔴 只要**有一行**有该档就不置灰（判据是「全组缺」不是「本行缺」）", () => {
    const cards = [row({ spread: null, total: null }), row({ spread, total: null })];

    expect(resolveDimmedOddsColumns(cards)).toEqual(["total"]);
  });

  it("三档齐全 → 一列都不灰；MONEYLINE 永不置灰（game 卡恒有决胜盘）", () => {
    expect(resolveDimmedOddsColumns([row({ spread, total })])).toEqual([]);
    expect(resolveDimmedOddsColumns([row({ spread: null, total: null })])).not.toContain(
      "moneyline",
    );
  });
});
