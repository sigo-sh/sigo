import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it } from "vitest";

import type { RawInfoRequester } from "@sigla/shared-kernel";

import type { OutcomeBrowseMarket } from "../domain/entities/OutcomeQuestion";
import outcomeMeta from "./__fixtures__/mainnet-outcomeMeta.2026-10-04.json";
import outcomeTemplates from "./__fixtures__/mainnet-outcomeTemplates.2026-10-04.json";
import perpCategories from "./__fixtures__/mainnet-perpCategories.2026-10-04.json";
import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

// 夹具：2026-10-04 mainnet 录制（outcomeMeta / outcomeTemplates 为 SIGLA-970 spike 07:00 UTC 原样，
// 模板 description 只裁掉 metadata 之前的长文；perpCategories 同日 07:23 UTC 录制）。
// 期望值对照官方 /outcomes 实测：Crypto tab 67 张、Sports 87 张、All 共 204 张（FINDINGS §3）。

interface WireFixture {
  readonly meta: unknown;
  readonly templates: Promise<unknown>;
  readonly perpCategories: Promise<ReadonlyArray<readonly [string, string]>>;
}

function repositoryOf(fixture: WireFixture): OutcomeInfoRepository {
  const infoClient = {
    outcomeMeta: () => Promise.resolve(fixture.meta),
    allMids: () => Promise.resolve({}),
    spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    perpCategories: () => fixture.perpCategories,
  } as unknown as InfoClient;
  const rawInfo: RawInfoRequester = {
    request: <T>(payload: unknown) => {
      expect(payload).toEqual({ type: "outcomeTemplates" });
      return fixture.templates as Promise<T>;
    },
  };
  return new OutcomeInfoRepository(infoClient, rawInfo);
}

function mainnetRepository(): OutcomeInfoRepository {
  return repositoryOf({
    meta: outcomeMeta,
    templates: Promise.resolve(outcomeTemplates),
    perpCategories: Promise.resolve(perpCategories as Array<[string, string]>),
  });
}

function standaloneIdOf(market: OutcomeBrowseMarket): number | undefined {
  return market.identity.kind === "standalone" ? market.identity.outcomeId : undefined;
}

function categoryOf(
  markets: ReadonlyArray<OutcomeBrowseMarket>,
  identity: OutcomeBrowseMarket["identity"],
): OutcomeBrowseMarket["category"] | undefined {
  return markets.find((market) => JSON.stringify(market.identity) === JSON.stringify(identity))
    ?.category;
}

describe("OutcomeInfoRepository 浏览分类（mainnet 2026-10-04 夹具）", () => {
  it.each([
    ["Recurring 区间 question", { kind: "question", questionId: 374 }, "crypto"],
    ["Recurring 二元 standalone", { kind: "standalone", outcomeId: 7852 }, "crypto"],
    ["binaryPrice · BTC · skew", { kind: "standalone", outcomeId: 5372 }, "crypto"],
    ["binaryPrice · HYPE · txyz", { kind: "standalone", outcomeId: 7349 }, "crypto"],
    ["binaryPrice · xyz:XYZ100 · skew", { kind: "standalone", outcomeId: 6483 }, "tradfi"],
    ["binaryPrice · xyz:SPCX · txyz", { kind: "standalone", outcomeId: 7350 }, "tradfi"],
    ["priceTouch · BTC · out", { kind: "standalone", outcomeId: 7173 }, "crypto"],
    ["priceTouch · xyz:CL · out", { kind: "standalone", outcomeId: 7920 }, "tradfi"],
    ["sportsContestWinner", { kind: "standalone", outcomeId: 6208 }, "sports"],
    ["sportsContestResult question", { kind: "question", questionId: 363 }, "sports"],
    ["sportsSpread", { kind: "standalone", outcomeId: 7029 }, "sports"],
    ["sportsTotal", { kind: "standalone", outcomeId: 7032 }, "sports"],
    ["sportsTournamentWinner question", { kind: "question", questionId: 198 }, "sports"],
    ["policyRateDecision question", { kind: "question", questionId: 289 }, "economics"],
    ["companyIpoConfirmed", { kind: "standalone", outcomeId: 2597 }, "economics"],
    ["companyIpoFirstDayMarketCap", { kind: "standalone", outcomeId: 7360 }, "economics"],
  ] as const)("%s → %s", async (_label, identity, expected) => {
    const markets = await mainnetRepository().getOutcomeBrowseMarkets();

    expect(categoryOf(markets, identity)).toBe(expected);
  });

  it("全量 204 张卡零 Other：Tradfi 40 / 模板加密价格并入 Crypto / companyIpo 并入 Economics", async () => {
    const markets = await mainnetRepository().getOutcomeBrowseMarkets();
    const countBy = (predicate: (market: OutcomeBrowseMarket) => boolean) =>
      markets.filter(predicate).length;
    const wireNameOf = (market: OutcomeBrowseMarket) =>
      outcomeMeta.outcomes.find((outcome) => outcome.outcome === standaloneIdOf(market))?.name;
    const isTemplate =
      (...ids: ReadonlyArray<string>) =>
      (market: OutcomeBrowseMarket) =>
        ids.some((id) => wireNameOf(market) === `template:${id}`);

    expect(markets).toHaveLength(204);
    expect(countBy((market) => market.category === "other")).toBe(0);
    expect(countBy((market) => market.category === "tradfi")).toBe(40);
    expect(countBy((market) => market.category === "crypto")).toBe(67);
    expect(countBy((market) => market.category === "sports")).toBe(87);
    expect(countBy((market) => market.category === "economics")).toBe(10);
    // 加密 perp 的价格模板 62 条全进 Crypto，companyIpo 8 条全进 Economics。
    const templateCrypto = markets.filter(isTemplate("binaryPrice", "priceTouch"));
    expect(templateCrypto.filter((market) => market.category === "crypto")).toHaveLength(62);
    const companyIpo = markets.filter(
      isTemplate("companyIpoConfirmed", "companyIpoFirstDayMarketCap"),
    );
    expect(companyIpo).toHaveLength(8);
    expect(companyIpo.every((market) => market.category === "economics")).toBe(true);
  });

  it("Sports / Economics 市场带分类图标，Recurring 保留标的图标", async () => {
    const markets = await mainnetRepository().getOutcomeBrowseMarkets();
    const find = (outcomeId: number) =>
      markets.find((market) => standaloneIdOf(market) === outcomeId);

    // wire sport:Football（outcome 6208 实测）命中 sports 分类图白名单（SIGLA-1357）。
    expect(find(6208)?.icon).toEqual({
      kind: "category",
      category: "sports",
      subCategory: "football",
    });
    expect(find(2597)?.icon).toEqual({
      kind: "category",
      category: "economics",
      subCategory: undefined,
    });
    expect(find(7852)?.icon).toEqual({ kind: "crypto", symbol: "BTC" });
  });
});

describe("OutcomeInfoRepository 浏览分类边界", () => {
  const priceTemplates = [
    {
      id: "binaryPrice",
      role: { standaloneOutcome: { sideNames: ["Yes", "No"] } },
      name: "{perp} above {threshold} at {time}?",
      description: "… metadata=category:price|subCategory:N/A",
      keywords: [
        ["perp", "hlPerp"],
        ["priceDescription", "string"],
        ["seconds", "uInt"],
        ["threshold", "uDecimal"],
        ["time", "dateTime"],
      ],
    },
  ];
  const standalone = (outcome: number, name: string, description: string) => ({
    outcome,
    name,
    description,
    sideSpecs: [{ name: "Yes" }, { name: "No" }],
  });

  it("HIP-3 perp 按 perpCategories：crypto → Crypto，五类 tradfi 之外（含大小写不符）→ Other", async () => {
    const markets = await repositoryOf({
      meta: {
        outcomes: [
          standalone(1, "template:binaryPrice", "perp:flx:BTC|threshold:1|time:20261005-0800"),
          standalone(2, "template:binaryPrice", "perp:km:EUR|threshold:1|time:20261005-0800"),
          standalone(3, "template:binaryPrice", "perp:km:US10Y|threshold:1|time:20261005-0800"),
          standalone(4, "template:binaryPrice", "perp:new:ASSET|threshold:1|time:20261005-0800"),
          standalone(5, "template:binaryPrice", "perp:io:OAI|threshold:1|time:20261005-0800"),
        ],
        questions: [],
      },
      templates: Promise.resolve(priceTemplates),
      perpCategories: Promise.resolve([
        ["flx:BTC", "crypto"],
        ["km:EUR", "FX"],
        ["km:US10Y", "rates"],
        ["io:OAI", "preipo"],
      ]),
    }).getOutcomeBrowseMarkets();

    expect(markets.map((market) => market.category)).toEqual([
      "crypto",
      "other",
      "other",
      "other",
      "tradfi",
    ]);
  });

  it("非模板市场读自身 description 的 metadata=category，再按标题 cpi|fed 兜底", async () => {
    const markets = await repositoryOf({
      meta: {
        outcomes: [
          standalone(1, "World Cup: Panama vs Croatia", "Rules. metadata=category:sports"),
          standalone(2, "June CPI year-over-year", "plain description"),
          standalone(3, "Will the Fed cut in June?", "plain description"),
          standalone(4, "Interest rates above 5%?", "plain description"),
          standalone(5, "Best picture 2027", "Rules. metadata=category:culture"),
        ],
        questions: [],
      },
      templates: Promise.resolve([]),
      perpCategories: Promise.resolve([]),
    }).getOutcomeBrowseMarkets();

    expect(markets.map((market) => market.category)).toEqual([
      "sports",
      "economics",
      "economics",
      "other",
      "other",
    ]);
  });

  it("outcomeTemplates / perpCategories 读失败时降级：Recurring 仍归 Crypto，模板市场归 Other", async () => {
    const markets = await repositoryOf({
      meta: {
        outcomes: [
          standalone(
            1,
            "Recurring",
            "class:priceBinary|underlying:BTC|expiry:20261005-0600|targetPrice:84888|period:1d",
          ),
          standalone(2, "template:binaryPrice", "perp:BTC|threshold:1|time:20261005-0800"),
        ],
        questions: [],
      },
      templates: Promise.reject(new Error("outcomeTemplates unavailable")),
      perpCategories: Promise.reject(new Error("perpCategories unavailable")),
    }).getOutcomeBrowseMarkets();

    expect(markets.map((market) => market.category)).toEqual(["crypto", "other"]);
  });
});
