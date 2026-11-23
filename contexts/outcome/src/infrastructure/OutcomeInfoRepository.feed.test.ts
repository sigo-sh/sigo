import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it } from "vitest";

import type { RawInfoRequester } from "@sigla/shared-kernel";

import {
  outcomeCardMatchesQuery,
  projectOutcomeCard,
  rankOutcomeCardsByVolume,
  type OutcomeCard,
} from "../application/browse/outcomeCard";
import outcomeMeta from "./__fixtures__/mainnet-outcomeMeta.2026-10-04.json";
import feedOrder from "./__fixtures__/mainnet-outcomesFeedOrder.2026-10-04.json";
import outcomeTemplates from "./__fixtures__/mainnet-outcomeTemplates.2026-10-04.json";
import perpCategories from "./__fixtures__/mainnet-perpCategories.2026-10-04.json";
import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

// 浏览列表缝（SIGLA-976）：mainnet 2026-10-04 录制夹具 → 组内默认顺序与搜索匹配面。
// 顺序的判官是官方 /outcomes All tab 的 DOM 卡片顺序 + 同一时刻 `spotMetaAndAssetCtxs` 的
// dayNtlVlm（SIGLA-970 FINDINGS §3，`browser/order-all.json` 裁剪）。crypto 组的 Recurring 已滚动、
// 与 outcomeMeta 夹具不同步，夹具只留 economics / tradfi / sports 三组。

async function mainnetCards(): Promise<ReadonlyArray<OutcomeCard>> {
  const assetCtxs = Object.entries(feedOrder.dayNtlVlm).map(([coin, dayNtlVlm]) => ({
    coin,
    dayNtlVlm,
    circulatingSupply: "0",
    markPx: "0",
  }));
  const infoClient = {
    outcomeMeta: () => Promise.resolve(outcomeMeta),
    allMids: () => Promise.resolve({}),
    spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, assetCtxs]),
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

describe("OutcomeInfoRepository → 浏览列表组内顺序（官方 /outcomes 实测回放）", () => {
  it.each(["economics", "tradfi", "sports"] as const)(
    "%s 组逐卡与官方 DOM 顺序一致（side 0 量降序，同量 question 在前、id 升序）",
    async (category) => {
      const cards = await mainnetCards();
      const officialOrder = feedOrder.officialOrder[category];
      const official = new Set<string>(officialOrder);

      const ranked = rankOutcomeCardsByVolume(
        cards.filter((card) => card.categoryKey === category),
      ).map((card) => card.identityKey);

      // 夹具录于官方 DOM 之前几分钟：只比两边都在架的卡，且要求覆盖官方组内全部卡片。
      expect(ranked.filter((key) => official.has(key))).toEqual(officialOrder);
    },
  );
});

describe("OutcomeInfoRepository → 浏览搜索匹配面", () => {
  it("question 卡可按 wire metadata 取值与结果名搜到（q198 英超冠军）", async () => {
    const card = cardOf(await mainnetCards(), "question:198");

    expect(outcomeCardMatchesQuery(card, "english premier league")).toBe(true);
    expect(outcomeCardMatchesQuery(card, "arsenal")).toBe(true);
    expect(outcomeCardMatchesQuery(card, "bundesliga")).toBe(false);
  });

  it("standalone 卡可按两侧名搜到（体育对战 WAS / IND）", async () => {
    const card = cardOf(await mainnetCards(), "standalone:6208");

    expect(outcomeCardMatchesQuery(card, "ind")).toBe(true);
    expect(outcomeCardMatchesQuery(card, "was")).toBe(true);
  });
});
