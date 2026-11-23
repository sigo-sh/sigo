/**
 * 两区分流 + 行式区的已完赛过滤（PRD A3 · 票 08/09）。纯函数层——**顺序**（先分流、再只滤行式那一半）
 * 与**保序**在这里钉死。
 *
 * 🔴 「非-game 卡不受已完赛判据影响」是**两层合起来**才成立的：这一层守「过滤只碰 `kind==="game"` 那一半」，
 * 「`ended=true` 的非-game 事件照旧投影出卡」那半条在 `predictionCard.test.ts`（`finished` 只长在 game 卡上，
 * 到了这一层已经没有别的形态能表达它）。
 */
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { BinaryPredictionCardView, GamePredictionCardView } from "@sigla/prediction";

import { splitGameSurfaceCards } from "./gameSurfaceSections";

/** 行式赛事卡（只喂分流/过滤真正读的两个字段，其余取够用的占位）。 */
function gameCard(eventId: string, finished: boolean): GamePredictionCardView {
  const side = (title: string) => ({
    title,
    tokenId: `${eventId}-${title}`,
    chance: new BigNumber(0.5),
    cents: new BigNumber(50),
    logoUrl: null,
    accent: null,
    score: null,
    record: null,
  });
  return {
    kind: "game",
    eventId,
    slug: `slug-${eventId}`,
    title: `Event ${eventId}`,
    imageUrl: null,
    volume: new BigNumber(1000),
    endDateIso: "2099-01-01T00:00:00Z",
    live: false,
    ended: false,
    startTimeIso: null,
    outcomes: [side("A"), side("B")],
    draw: null,
    spread: null,
    total: null,
    gameNumber: null,
    finished,
    leagueSlug: "mlb",
  };
}

/** `Futures & props` 那一区的卡（非-game，**没有** `finished` 这个字段）。 */
function futuresCard(eventId: string): BinaryPredictionCardView {
  return {
    kind: "binary",
    eventId,
    slug: `slug-${eventId}`,
    title: `Futures ${eventId}`,
    imageUrl: null,
    volume: new BigNumber(2000),
    endDateIso: "2099-01-01T00:00:00Z",
    yesTokenId: `${eventId}-y`,
    yesChance: new BigNumber(0.4),
    yesCents: new BigNumber(40),
    noCents: new BigNumber(60),
  };
}

describe("splitGameSurfaceCards", () => {
  it("按投影后的 kind 分两区，各自保序", () => {
    const sections = splitGameSurfaceCards([
      gameCard("g1", false),
      futuresCard("f1"),
      gameCard("g2", false),
      futuresCard("f2"),
    ]);

    expect(sections.rows.map((c) => c.eventId)).toEqual(["g1", "g2"]);
    expect(sections.gridCards.map((c) => c.eventId)).toEqual(["f1", "f2"]);
  });

  it("已完赛的赛事行整行不进行式区（`finished=true` ⇒ 滤）", () => {
    const sections = splitGameSurfaceCards([
      gameCard("g1", true),
      gameCard("g2", false),
      gameCard("g3", true),
    ]);

    expect(sections.rows.map((c) => c.eventId)).toEqual(["g2"]);
  });

  /**
   * ⚠️ 这条**只证「方卡区一张不少」**，证不了「分流一定在过滤之前」——非-game 视图连 `finished` 字段
   * 都没有（`BinaryPredictionCardView` 不声明它），把两步倒过来写行为完全一样。那个先后是**类型给的**，
   * 不是这条闸给的；别把它读成顺序的证明。
   */
  it("🔴 过滤只施加在行式区：方卡区一张不少", () => {
    const sections = splitGameSurfaceCards([
      gameCard("g1", true),
      futuresCard("f1"),
      futuresCard("f2"),
    ]);

    expect(sections.rows).toHaveLength(0);
    expect(sections.gridCards.map((c) => c.eventId)).toEqual(["f1", "f2"]);
  });
});
