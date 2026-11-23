import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { buildOutcomeTokenIndex } from "../domain/calculators/market/outcomeTokenIndex";
import { OutcomeToken } from "../domain/entities/OutcomeToken";
import type { CommentPosition } from "../domain/entities/PredictionComment";
import { PredictionEvent } from "../domain/entities/PredictionEvent";
import { PredictionMarket } from "../domain/entities/PredictionMarket";
import { projectHolderBadges } from "./holderBadges";

const market = (id: string, a: [string, string], b: [string, string]) =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle: null,
    isResolved: false,
    tokens: [
      new OutcomeToken({ clobTokenId: a[0], label: a[1], price: "0.5" }),
      new OutcomeToken({ clobTokenId: b[0], label: b[1], price: "0.5" }),
    ],
  });

const eventWith = (markets: readonly PredictionMarket[]) =>
  new PredictionEvent({
    id: "790212",
    slug: "btc-updown-5m",
    title: "Bitcoin Up or Down",
    imageUrl: null,
    endDateIso: null,
    volume: 0,
    volume24hr: 0,
    liquidity: 0,
    negRisk: false,
    markets,
  });

const position = (tokenId: string, shares: string): CommentPosition => ({
  tokenId,
  shares: new BigNumber(shares),
});

const upDownIndex = () =>
  buildOutcomeTokenIndex(eventWith([market("m", ["up", "Up"], ["down", "Down"])]));

describe("buildOutcomeTokenIndex", () => {
  it("每个 token 认得自己的 label、同 market 的对手与行内位次", () => {
    const index = upDownIndex();

    expect(index.get("up")).toEqual({
      label: "Up",
      oppositeTokenId: "down",
      sideIndex: 0,
      isYesNo: false,
    });
    expect(index.get("down")).toEqual({
      label: "Down",
      oppositeTokenId: "up",
      sideIndex: 1,
      isYesNo: false,
    });
  });

  it("别的 event 的 token 查不到（映射只覆盖当前 event，静默无徽章是已知行为）", () => {
    expect(upDownIndex().get("other-window-token")).toBeUndefined();
  });
});

describe("projectHolderBadges", () => {
  it("同 market 对手 token 相减取净额，side 取 label 原样", () => {
    const badges = projectHolderBadges(
      [position("up", "3000"), position("down", "630")],
      upDownIndex(),
    );

    expect(badges).toHaveLength(1);
    expect(badges[0]!.side).toBe("Up");
    expect(badges[0]!.shares.toString()).toBe("2370");
  });

  it("负净额不出徽章（对手侧更重的那条被门槛吃掉）", () => {
    const badges = projectHolderBadges(
      [position("up", "10"), position("down", "3000")],
      upDownIndex(),
    );

    expect(badges.map((b) => b.side)).toEqual(["Down"]);
  });

  it("门槛：净额 0.11 出、恰好 0.1 不出、0.099 不出（严格大于）", () => {
    const index = upDownIndex();

    expect(projectHolderBadges([position("up", "0.11")], index)).toHaveLength(1);
    expect(projectHolderBadges([position("up", "0.1")], index)).toEqual([]);
    expect(projectHolderBadges([position("up", "0.099")], index)).toEqual([]);
  });

  it("按净额降序 —— 毛额大但被对手抵掉的排在后面", () => {
    const index = buildOutcomeTokenIndex(
      eventWith([
        market("m1", ["yes1", "Yes"], ["no1", "No"]),
        market("m2", ["yes2", "Yes"], ["no2", "No"]),
      ]),
    );

    const badges = projectHolderBadges(
      [position("yes1", "9000"), position("no1", "8900"), position("yes2", "500")],
      index,
    );

    expect(badges.map((b) => b.tokenId)).toEqual(["yes2", "yes1"]);
    expect(badges.map((b) => b.shares.toString())).toEqual(["500", "100"]);
  });

  it("至多 8 个（第 9 名被裁掉）", () => {
    const markets = Array.from({ length: 9 }, (_, i) =>
      market(`m${i}`, [`yes${i}`, "Yes"], [`no${i}`, "No"]),
    );
    const positions = Array.from({ length: 9 }, (_, i) => position(`yes${i}`, String(i + 1)));

    const badges = projectHolderBadges(positions, buildOutcomeTokenIndex(eventWith(markets)));

    expect(badges).toHaveLength(8);
    // 降序 ⇒ 被裁掉的是最小那条。
    expect(badges.map((b) => b.shares.toString())).toEqual([
      "9",
      "8",
      "7",
      "6",
      "5",
      "4",
      "3",
      "2",
    ]);
  });

  it("非二元 market 没有唯一对手 ⇒ 不猜，按毛额各自出徽章", () => {
    const threeWay = new PredictionMarket({
      id: "m3",
      conditionId: "0xm3",
      groupItemTitle: null,
      isResolved: false,
      tokens: [
        new OutcomeToken({ clobTokenId: "a", label: "A", price: "0.4" }),
        new OutcomeToken({ clobTokenId: "b", label: "B", price: "0.4" }),
        new OutcomeToken({ clobTokenId: "c", label: "C", price: "0.2" }),
      ],
    });
    const index = buildOutcomeTokenIndex(eventWith([threeWay]));

    expect(index.get("a")?.oppositeTokenId).toBeNull();
    const badges = projectHolderBadges([position("a", "10"), position("b", "4")], index);
    expect(badges.map((badge) => [badge.side, badge.shares.toString()])).toEqual([
      ["A", "10"],
      ["B", "4"],
    ]);
  });

  it("查不到 meta 的持仓直接跳过（别的窗的仓位）", () => {
    expect(projectHolderBadges([position("other-window-token", "5000")], upDownIndex())).toEqual(
      [],
    );
  });

  it("份额全程 BigNumber（含 6 位小数不失真）", () => {
    const badges = projectHolderBadges(
      [position("up", "105894.961828"), position("down", "0.000001")],
      upDownIndex(),
    );

    expect(badges[0]!.shares).toBeInstanceOf(BigNumber);
    expect(badges[0]!.shares.toString()).toBe("105894.961827");
  });
});
