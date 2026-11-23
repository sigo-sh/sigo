import { describe, expect, it } from "vitest";

import { OutcomeToken } from "../../entities/OutcomeToken";
import { PredictionEvent, type PredictionEventFields } from "../../entities/PredictionEvent";
import { PredictionMarket } from "../../entities/PredictionMarket";
import { isFinishedGame } from "./finishedGame";

/** 两队盘的决胜 market（NFL / MLB / 电竞 / 网球实测形态）。 */
const moneylineMarket = (
  id: string,
  isResolved: boolean,
  prices: [string, string],
): PredictionMarket =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle: null,
    sportsMarketType: "moneyline",
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-h`, label: "Home", price: prices[0] }),
      new OutcomeToken({ clobTokenId: `${id}-a`, label: "Away", price: prices[1] }),
    ],
    isResolved,
  });

/** 三向盘的一支（Yes/No 腿，**每条都满足 `isMoneyline`**）。 */
const legMarket = (id: string, isResolved: boolean, yesPrice: string): PredictionMarket =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle: id,
    sportsMarketType: "moneyline",
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-y`, label: "Yes", price: yesPrice }),
      new OutcomeToken({ clobTokenId: `${id}-n`, label: "No", price: "0.5" }),
    ],
    isResolved,
  });

/** 非决胜腿（大小分盘）——判据只看 moneyline，这条进来是为了证明它**不参与**。 */
const totalsMarket = (id: string, isResolved: boolean): PredictionMarket =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle: null,
    sportsMarketType: "totals",
    line: 8.5,
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-o`, label: "Over", price: "0.5" }),
      new OutcomeToken({ clobTokenId: `${id}-u`, label: "Under", price: "0.5" }),
    ],
    isResolved,
  });

/**
 * 赛事 event。🔴 **`ended` 走 `Partial` 展开而不是恒传一个布尔**：AC ① 那条夹具要的是「`ended` 键
 * **缺席**」（ITF 实测 53/53 行如此），写成 `ended: false` 会测成另一条路径 = 假绿。
 */
const gameEvent = (
  markets: PredictionMarket[],
  ended: Partial<Pick<PredictionEventFields, "ended">> = {},
): PredictionEvent =>
  new PredictionEvent({
    id: "g",
    slug: "a-vs-b",
    title: "A vs B",
    imageUrl: null,
    endDateIso: "2026-08-06T00:00:00Z",
    volume: 0,
    volume24hr: 0,
    liquidity: 0,
    negRisk: false,
    tags: ["sports", "games"],
    markets,
    ...ended,
  });

describe("isFinishedGame — `ended === true || 全部 moneyline 腿 closed`（票 09）", () => {
  it("🔴 `ended` 键**缺席**但链上已裁决（决胜盘 closed、价钉 1/0）→ true", () => {
    const event = gameEvent([moneylineMarket("ml", true, ["1", "0"])]);
    // 前置：这条夹具走的是「全部腿 closed」那一支，不是 `ended` 那一支（否则本例恒绿）
    expect(event.ended).toBe(false);

    expect(isFinishedGame(event)).toBe(true);
  });

  it("决胜盘还在收单（closed=false）且无 `ended` 键 → false（保留）", () => {
    expect(isFinishedGame(gameEvent([moneylineMarket("ml", false, ["0.62", "0.38"])]))).toBe(false);
  });

  it("🔴 足球三向「两条 closed 一条没」→ false（判据是**全部**不是任一）", () => {
    const event = gameEvent([
      legMarket("l-home", true, "0"),
      legMarket("l-draw", true, "0"),
      legMarket("l-away", false, "1"),
    ]);

    expect(isFinishedGame(event)).toBe(false);
  });

  it("足球三向三条全 closed → true（「全部」的另一半：满足了就该滤）", () => {
    const event = gameEvent([
      legMarket("l-home", true, "1"),
      legMarket("l-draw", true, "0"),
      legMarket("l-away", true, "0"),
    ]);

    expect(isFinishedGame(event)).toBe(true);
  });

  it("🔴 已取消场（`ended=true` 但九条盘仍在收单）→ **照样滤**（已明示接受的误伤）", () => {
    const event = gameEvent(
      [moneylineMarket("ml", false, ["0.5", "0.5"]), totalsMarket("tot", false)],
      { ended: true },
    );

    expect(isFinishedGame(event)).toBe(true);
  });

  it("非决胜腿 closed 不参与判据（大小分已结算、决胜盘没有 → false）", () => {
    const event = gameEvent([
      moneylineMarket("ml", false, ["0.5", "0.5"]),
      totalsMarket("tot", true),
    ]);

    expect(isFinishedGame(event)).toBe(false);
  });

  it("一条决胜腿都没有 → false（`[].every()` 恒真，守卫不是冗余）", () => {
    expect(isFinishedGame(gameEvent([totalsMarket("tot", true)]))).toBe(false);
  });
});
