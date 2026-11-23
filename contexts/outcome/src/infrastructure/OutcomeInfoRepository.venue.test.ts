import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it } from "vitest";

import type { RawInfoRequester } from "@sigla/shared-kernel";

import { outcomeVenues } from "../domain/calculators/outcomeVenue";
import type { OutcomeBrowseMarket } from "../domain/entities/OutcomeQuestion";
import outcomeMeta from "./__fixtures__/mainnet-outcomeMeta.2026-10-04.json";
import outcomeTemplates from "./__fixtures__/mainnet-outcomeTemplates.2026-10-04.json";
import perpCategories from "./__fixtures__/mainnet-perpCategories.2026-10-04.json";
import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

// 夹具：2026-10-04 mainnet 录制（venue 分布 out 149 / txyz 87 / skew 61 / 缺失 8，缺失的全是 Recurring）。
// Deployer 下拉口径对照官方 /outcomes 源码与实测（SIGLA-970 FINDINGS §4）。

function mainnetMarkets(): Promise<ReadonlyArray<OutcomeBrowseMarket>> {
  const infoClient = {
    outcomeMeta: () => Promise.resolve(outcomeMeta),
    allMids: () => Promise.resolve({}),
    spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    perpCategories: () => Promise.resolve(perpCategories),
  } as unknown as InfoClient;
  const rawInfo: RawInfoRequester = {
    request: <T>() => Promise.resolve(outcomeTemplates as T),
  };
  return new OutcomeInfoRepository(infoClient, rawInfo).getOutcomeBrowseMarkets();
}

function marketOf(
  markets: ReadonlyArray<OutcomeBrowseMarket>,
  identity: OutcomeBrowseMarket["identity"],
): OutcomeBrowseMarket | undefined {
  return markets.find((market) => JSON.stringify(market.identity) === JSON.stringify(identity));
}

describe("OutcomeInfoRepository 市场级 Venue（mainnet 2026-10-04 夹具）", () => {
  it.each([
    ["question 取名下 outcome 的 venue · out", { kind: "question", questionId: 289 }, "out"],
    ["standalone 取自身 venue · skew", { kind: "standalone", outcomeId: 5372 }, "skew"],
    ["standalone 取自身 venue · txyz", { kind: "standalone", outcomeId: 7349 }, "txyz"],
    ["Recurring question 无 venue", { kind: "question", questionId: 374 }, undefined],
    ["Recurring standalone 无 venue", { kind: "standalone", outcomeId: 7852 }, undefined],
  ] as const)("%s", async (_label, identity, expected) => {
    const market = marketOf(await mainnetMarkets(), identity);

    expect(market).toBeDefined();
    expect(market?.venue).toBe(expected);
    // 缺失就是缺省，不补默认值（CONTEXT §Venue）。
    if (expected === undefined) expect(market).not.toHaveProperty("venue");
  });

  it("venue 列表 = 在架市场出现过的 venue 去重后升序，不是 deployers[] 的 wire 顺序", async () => {
    const markets = await mainnetMarkets();

    expect(outcomeMeta.deployers.map((deployer) => deployer.venue)).toEqual([
      "skew",
      "out",
      "txyz",
    ]);
    expect(outcomeVenues(markets)).toEqual(["out", "skew", "txyz"]);
  });
});
