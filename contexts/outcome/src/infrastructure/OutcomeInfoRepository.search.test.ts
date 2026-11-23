import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it } from "vitest";

import type { RawInfoRequester } from "@sigla/shared-kernel";

import type { OutcomeBrowseMarket } from "../domain/entities/OutcomeQuestion";
import outcomeMeta from "./__fixtures__/mainnet-outcomeMeta.2026-10-04.json";
import outcomeTemplates from "./__fixtures__/mainnet-outcomeTemplates.2026-10-04.json";
import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

// SIGLA-1356：浏览搜索 metadata 分量改按官方 `m(spec)` 口径（渲染后 description 的 `metadata=`
// 段严格解析），回归用 mainnet 2026-10-04 夹具（SIGLA-970 spike 录制，同 category 测试）核对。
// 官方实测对照见票面：`2026` 19 张、`perp` 44 张（我方曾各报 303 / 16），根因是 wire keyword pipe
// （`time:` / `threshold:` / `perp:` 等）被当成了 metadata 取值。

function mainnetRepository(): OutcomeInfoRepository {
  const infoClient = {
    outcomeMeta: () => Promise.resolve(outcomeMeta),
    allMids: () => Promise.resolve({}),
    spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    perpCategories: () => Promise.resolve([]),
  } as unknown as InfoClient;
  const rawInfo: RawInfoRequester = {
    request: <T>() => Promise.resolve(outcomeTemplates as T),
  };
  return new OutcomeInfoRepository(infoClient, rawInfo);
}

function standaloneOf(
  markets: ReadonlyArray<OutcomeBrowseMarket>,
  outcomeId: number,
): OutcomeBrowseMarket {
  const market = markets.find(
    (candidate) =>
      candidate.identity.kind === "standalone" && candidate.identity.outcomeId === outcomeId,
  );
  if (market === undefined) throw new Error(`夹具缺 standalone ${outcomeId}`);
  return market;
}

function questionOf(
  markets: ReadonlyArray<OutcomeBrowseMarket>,
  questionId: number,
): OutcomeBrowseMarket {
  const market = markets.find(
    (candidate) =>
      candidate.identity.kind === "question" && candidate.identity.questionId === questionId,
  );
  if (market === undefined) throw new Error(`夹具缺 question ${questionId}`);
  return market;
}

describe("OutcomeInfoRepository 浏览搜索 metadata 分量（mainnet 2026-10-04 夹具）", () => {
  it("binaryPrice · BTC · skew（outcome 5372）：metadata 取值是渲染后的 category/subCategory/semanticRestriction，不含 wire keyword", async () => {
    const markets = await mainnetRepository().getOutcomeBrowseMarkets();
    const market = standaloneOf(markets, 5372);

    expect(market.searchKeywords).toEqual([
      "price",
      "N/A",
      "This market must refer to the price of a Hyperliquid perp.",
    ]);
    // 回归断言：旧实现会把 wire keyword pipe 的取值（perp/time/threshold 等）当成搜索词。
    expect(market.searchKeywords.some((keyword) => keyword.includes("202"))).toBe(false);
  });

  it("sportsContestResult question（363）：按渲染后 metadata 取值，subCategory 占位 {sport} 代入为 Soccer", async () => {
    const markets = await mainnetRepository().getOutcomeBrowseMarkets();
    const market = questionOf(markets, 363);

    expect(market.searchKeywords).toEqual([
      "sports",
      "Soccer",
      "This market must refer to a single scheduled sports contest.",
    ]);
  });

  it("Recurring question（374）：wire description 无 metadata= 段，搜索分量为空（年份不再几乎命中全部卡）", async () => {
    const markets = await mainnetRepository().getOutcomeBrowseMarkets();
    const market = questionOf(markets, 374);

    expect(market.searchKeywords).toEqual([]);
  });

  it("全量夹具：没有任何市场的 metadata 分量混入年份 / 小数（wire keyword pipe 泄漏的旧症状）", async () => {
    const markets = await mainnetRepository().getOutcomeBrowseMarkets();
    const leaked = markets.filter((market) =>
      market.searchKeywords.some((keyword) => /^\d{4,}$|^\d+-\d+$/.test(keyword)),
    );

    expect(leaked).toEqual([]);
  });
});
