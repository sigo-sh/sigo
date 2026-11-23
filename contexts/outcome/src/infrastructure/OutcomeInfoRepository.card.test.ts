import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it } from "vitest";

import type { RawInfoRequester } from "@sigla/shared-kernel";

import { projectOutcomeCard, type OutcomeCard } from "../application/browse/outcomeCard";
import outcomeMeta from "./__fixtures__/mainnet-outcomeMeta.2026-10-04.json";
import outcomeTemplates from "./__fixtures__/mainnet-outcomeTemplates.2026-10-04.json";
import perpCategories from "./__fixtures__/mainnet-perpCategories.2026-10-04.json";
import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

// 卡片投影缝（SIGLA-973）：mainnet 2026-10-04 录制夹具 → OutcomeCard 行。对照官方 /outcomes：
// question 卡按概率排名后只列前 3 行（`FEED_CARD_OUTCOME_LIMIT = 3`，SIGLA-970 FINDINGS §4），
// footer `Outcomes (N)` 取全部活跃结果数；standalone 卡两侧各一行，标签取 side label。
// mark / mid 夹具未录，按用例分别注入；展示取 mark，mid 仅供持仓估值。

async function mainnetCards(
  mids: Record<string, string>,
  marks: Record<string, string> = {},
): Promise<ReadonlyArray<OutcomeCard>> {
  const infoClient = {
    outcomeMeta: () => Promise.resolve(outcomeMeta),
    allMids: () => Promise.resolve(mids),
    spotMetaAndAssetCtxs: () =>
      Promise.resolve([
        { tokens: [], universe: [] },
        Object.entries(marks).map(([coin, markPx]) => ({
          coin,
          markPx,
          dayNtlVlm: "0",
          circulatingSupply: "0",
        })),
      ]),
    perpCategories: () => Promise.resolve(perpCategories),
  } as unknown as InfoClient;
  const rawInfo: RawInfoRequester = {
    request: <T>() => Promise.resolve(outcomeTemplates as T),
  };
  const markets = await new OutcomeInfoRepository(infoClient, rawInfo).getOutcomeBrowseMarkets();
  return markets.flatMap((market) => projectOutcomeCard(market) ?? []);
}

function cardOf(cards: ReadonlyArray<OutcomeCard>, key: OutcomeCard["identityKey"]): OutcomeCard {
  const card = cards.find((candidate) => candidate.identityKey === key);
  if (card === undefined) throw new Error(`夹具缺 ${key}`);
  return card;
}

/** 行 → [coin, 概率, 倍数(2dp)]；缺失记 undefined。 */
function rowQuotes(card: OutcomeCard) {
  return card.rows.map((row) => [row.coin, row.chance?.toString(), row.multiplier?.toFixed(2)]);
}

describe("OutcomeInfoRepository → OutcomeCard 报价行（mainnet 2026-10-04 夹具）", () => {
  it("mid 不同于 mark 时，两侧概率与倍数各取自己的 mark", async () => {
    const card = cardOf(
      await mainnetCards(
        { "#62080": "0.32", "#62081": "0.68" },
        { "#62080": "0.37", "#62081": "0.63" },
      ),
      "standalone:6208",
    );

    expect(rowQuotes(card)).toEqual([
      ["#62080", "0.37", "2.70"],
      ["#62081", "0.63", "1.59"],
    ]);
  });

  it("两侧 mark 之和不为 1 仍独立展示，不归一化或镜像", async () => {
    const card = cardOf(
      await mainnetCards({}, { "#62080": "0.37", "#62081": "0.8" }),
      "standalone:6208",
    );

    expect(rowQuotes(card)).toEqual([
      ["#62080", "0.37", "2.70"],
      ["#62081", "0.8", "1.25"],
    ]);
  });

  it.each([
    [
      { "#62080": "0.37" },
      [
        ["#62080", "0.37", "2.70"],
        ["#62081", undefined, undefined],
      ],
    ],
    [
      { "#62081": "0.63" },
      [
        ["#62080", undefined, undefined],
        ["#62081", "0.63", "1.59"],
      ],
    ],
  ])("任一侧 mark 缺失都不隐藏另一侧，也不退回 mid：%j", async (marks, expected) => {
    const card = cardOf(
      await mainnetCards({ "#62080": "0.32", "#62081": "0.68" }, marks),
      "standalone:6208",
    );

    expect(rowQuotes(card)).toEqual(expected);
  });

  it("mark 为 0 保留零概率且无倍数，不退回非零 mid（用户裁决）", async () => {
    const card = cardOf(
      await mainnetCards({ "#62080": "0.32" }, { "#62080": "0", "#62081": "0.63" }),
      "standalone:6208",
    );

    expect(rowQuotes(card)).toEqual([
      ["#62080", "0", undefined],
      ["#62081", "0.63", "1.59"],
    ]);
  });

  it("多结果 question：按概率降序列前 3 行，同概率守 wire 原序，Outcomes (N) 计全部活跃结果", async () => {
    // q198 英超冠军 6 个 named outcome（1473–1478）：1473 与 1475 同为 0.3，1476 无盘口，1478 概率 0。
    const card = cardOf(
      await mainnetCards(
        {},
        {
          "#14730": "0.3",
          "#14740": "0.45",
          "#14750": "0.3",
          "#14770": "0.05",
          "#14780": "0",
        },
      ),
      "question:198",
    );

    expect(card.isBinary).toBe(false);
    expect(card.outcomeCount).toBe(6);
    expect(rowQuotes(card)).toEqual([
      ["#14740", "0.45", "2.22"],
      ["#14730", "0.3", "3.33"],
      ["#14750", "0.3", "3.33"],
    ]);
  });

  it("缺概率沉底且倍数缺省，同概率守 wire 原序", async () => {
    // q363 葡萄牙 v 挪威：6834 无盘口，6835 / 6836 同为 0.2。
    const card = cardOf(
      await mainnetCards({}, { "#68350": "0.2", "#68360": "0.2" }),
      "question:363",
    );

    expect(card.outcomeCount).toBe(3);
    expect(rowQuotes(card)).toEqual([
      ["#68350", "0.2", "5.00"],
      ["#68360", "0.2", "5.00"],
      ["#68340", undefined, undefined],
    ]);
  });

  it("FOMC 决议：行标签取结果名，概率 0 的结果倍数缺省（壳显示 —）", async () => {
    const card = cardOf(
      await mainnetCards({}, { "#36000": "0.82", "#36010": "0", "#36020": "0.18" }),
      "question:289",
    );

    expect(card.rows.map((row) => row.label)).toEqual(["No change", "Increase", "Decrease"]);
    expect(rowQuotes(card)).toEqual([
      ["#36000", "0.82", "1.22"],
      ["#36020", "0.18", "5.56"],
      ["#36010", "0", undefined],
    ]);
  });

  it("体育对战 standalone：两行标签取 side label（队名），两侧概率独立取 mark", async () => {
    const card = cardOf(
      await mainnetCards({}, { "#62080": "0.6", "#62081": "0.4" }),
      "standalone:6208",
    );

    expect(card.isBinary).toBe(true);
    expect(card.isYesNoBinary).toBe(false);
    expect(card.rows.map((row) => row.label)).toEqual(["WAS", "IND"]);
    expect(rowQuotes(card)).toEqual([
      ["#62080", "0.6", "1.67"],
      ["#62081", "0.4", "2.50"],
    ]);
  });

  it("Yes / No 二元 standalone：两行 Yes / No 各带倍数", async () => {
    const card = cardOf(
      await mainnetCards({}, { "#73490": "0.25", "#73491": "0.75" }),
      "standalone:7349",
    );

    expect(card.isYesNoBinary).toBe(true);
    expect(card.rows.map((row) => row.label)).toEqual(["Yes", "No"]);
    expect(rowQuotes(card)).toEqual([
      ["#73490", "0.25", "4.00"],
      ["#73491", "0.75", "1.33"],
    ]);
  });
});
