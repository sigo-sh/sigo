import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it } from "vitest";

import type { RawInfoRequester } from "@sigla/shared-kernel";

import outcomeTemplates from "./__fixtures__/mainnet-outcomeTemplates.2026-10-04.json";
import { OutcomeInfoRepository } from "./OutcomeInfoRepository";

describe("OutcomeInfoRepository", () => {
  it("逐字透传非空 venue，空字符串或字段缺失保持 undefined", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            { outcome: 1, name: "With venue", description: "", sideSpecs: [], venue: "mkr" },
            { outcome: 2, name: "Empty venue", description: "", sideSpecs: [], venue: "" },
            { outcome: 3, name: "Missing venue", description: "", sideSpecs: [] },
          ],
          questions: [],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    } as unknown as InfoClient;

    const markets = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    expect(markets.map((market) => market.slots[0]?.venue)).toEqual(["mkr", undefined, undefined]);
    expect(markets.map((market) => market.venue)).toEqual(["mkr", undefined, undefined]);
  });

  it("browse universe 包含 active question 与 unclaimed outcome，settled/fallback 不重复", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            {
              outcome: 1,
              name: "Active",
              description: "",
              sideSpecs: [{ name: "Yes" }, { name: "No" }],
              quoteToken: "USDC",
            },
            {
              outcome: 2,
              name: "Settled",
              description: "",
              sideSpecs: [{ name: "Yes" }, { name: "No" }],
              quoteToken: "USDC",
            },
            {
              outcome: 3,
              name: "Fallback",
              description: "",
              sideSpecs: [{ name: "Yes" }, { name: "No" }],
              quoteToken: "USDC",
            },
            {
              outcome: 4,
              name: "June Fed rate change",
              description: "",
              sideSpecs: [{ name: "Change" }, { name: "No Change" }],
              quoteToken: "USDH",
            },
            {
              outcome: 5,
              name: "Only settled",
              description: "",
              sideSpecs: [{ name: "Yes" }, { name: "No" }],
              quoteToken: "USDC",
            },
          ],
          questions: [
            {
              question: 10,
              name: "Question fixture",
              description: "",
              fallbackOutcome: 3,
              namedOutcomes: [1],
              settledNamedOutcomes: [2],
            },
            {
              question: 20,
              name: "Fully settled question",
              description: "",
              fallbackOutcome: 3,
              namedOutcomes: [],
              settledNamedOutcomes: [5],
            },
          ],
        }),
      allMids: () => Promise.resolve({ "#10": "0.4", "#40": "0.25", "#41": "0.75" }),
      spotMetaAndAssetCtxs: () =>
        Promise.resolve([
          { tokens: [], universe: [] },
          [
            { coin: "#40", markPx: "0.37", dayNtlVlm: "121.5" },
            { coin: "#41", markPx: "0.8", dayNtlVlm: "0" },
          ],
        ]),
    } as unknown as InfoClient;

    const markets = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    expect(markets.map((market) => market.identity)).toEqual([
      { kind: "question", questionId: 10 },
      { kind: "standalone", outcomeId: 4 },
    ]);
    expect(markets[0]?.slots.map((slot) => slot.outcomeId)).toEqual([1]);
    expect(markets[1]).toMatchObject({
      name: "June Fed rate change",
      category: "economics",
      slots: [
        {
          outcomeId: 4,
          name: "June Fed rate change",
          yesCoin: "#40",
          // 估值 mark 读 spotAssetCtx markPx（与 yesChance 同源），不再是 allMids（SIGLA-1449）。
          yesMarkPx: "0.37",
          noMarkPx: "0.8",
          // 下单参考 mid 仍读 allMids，与上面的估值 mark 解耦。
          yesOrderMidPx: "0.25",
          noOrderMidPx: "0.75",
          quoteToken: "USDH",
          sides: [
            { binarySide: 0, label: "Change", token: 40 },
            { binarySide: 1, label: "No Change", token: 41 },
          ],
        },
      ],
    });
    expect(markets[1]?.slots[0]?.volume24h?.toString()).toBe("121.5");
    expect(markets[1]?.slots[0]?.yesChance?.toString()).toBe("0.37");
    expect(markets[1]?.slots[0]?.noChance?.toString()).toBe("0.8");
  });

  it("按 outcome coin identity 只投影 active Yes 侧 24h quote volume", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            { outcome: 1, name: "A", description: "", sideSpecs: [] },
            { outcome: 2, name: "B", description: "", sideSpecs: [] },
            { outcome: 3, name: "Settled", description: "", sideSpecs: [] },
            { outcome: 4, name: "Fallback", description: "", sideSpecs: [] },
            { outcome: 5, name: "Missing", description: "", sideSpecs: [] },
            { outcome: 6, name: "Invalid", description: "", sideSpecs: [] },
          ],
          questions: [
            {
              question: 10,
              name: "Volume fixture",
              description: "",
              fallbackOutcome: 4,
              namedOutcomes: [1, 2, 3, 4, 5, 6],
              settledNamedOutcomes: [3],
            },
          ],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () =>
        Promise.resolve([
          { tokens: [], universe: [] },
          [
            { coin: "#21", dayNtlVlm: "999" },
            { coin: "#20", dayNtlVlm: "77.9328" },
            { coin: "#10", dayNtlVlm: "87.3167" },
            { coin: "#30", dayNtlVlm: "200" },
            { coin: "#40", dayNtlVlm: "300" },
            { coin: "#11", dayNtlVlm: "invalid" },
            { coin: "#60", dayNtlVlm: "invalid" },
          ],
        ]),
    } as unknown as InfoClient;

    const questions = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    expect(questions[0]?.slots.map((slot) => [slot.outcomeId, slot.volume24h?.toString()])).toEqual(
      [
        [1, "87.3167"],
        [2, "77.9328"],
        [5, "0"],
        [6, "0"],
      ],
    );
  });

  it("按每个 outcome identity 投影打乱顺序的 sports 与 policy slot", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            {
              outcome: 1,
              name: "template:sportsContestParticipant2",
              description: "participant:Cats",
              sideSpecs: [],
            },
            { outcome: 2, name: "template:sportsContestDraw2", description: "", sideSpecs: [] },
            {
              outcome: 3,
              name: "template:sportsContestParticipant2",
              description: "participant:Humans",
              sideSpecs: [],
            },
            { outcome: 4, name: "template:policyRateNoChange", description: "", sideSpecs: [] },
            { outcome: 5, name: "template:policyRateDecrease", description: "", sideSpecs: [] },
            { outcome: 6, name: "template:policyRateIncrease", description: "", sideSpecs: [] },
          ],
          questions: [
            {
              question: 10,
              name: "template:sportsContestResult",
              description:
                "competition:Hypurr Dodgeball League|contestType:Match|countedPlay:full game|officialSource:HDL|participantA:Cats|participantB:Humans|resolutionDeadline:20261005-1200|scheduledStart:20261004-1200|season:2026|sport:dodgeball|stage:Final",
              fallbackOutcome: 99,
              namedOutcomes: [2, 3, 1],
              settledNamedOutcomes: [],
            },
            {
              question: 11,
              name: "template:policyRateDecision",
              description:
                "decisionDeadline:20261209-2300|decisionLabel:September 2026|institution:Federal Reserve|officialSource:Federal Reserve|policyMeasure:upper bound|scheduledDecision:20261028-1800",
              fallbackOutcome: 98,
              namedOutcomes: [6, 4, 5],
              settledNamedOutcomes: [],
            },
          ],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    } as unknown as InfoClient;

    const rawInfo: RawInfoRequester = {
      request: <T>() => Promise.resolve(outcomeTemplates as T),
    };
    const questions = await new OutcomeInfoRepository(
      infoClient,
      rawInfo,
    ).getOutcomeBrowseMarkets();

    expect(questions[0]).toMatchObject({
      name: "Hypurr Dodgeball League Final: Cats v Humans",
      slots: [{ name: "Draw" }, { name: "Humans" }, { name: "Cats" }],
    });
    expect(questions[1]).toMatchObject({
      name: "Federal Reserve September 2026 rate decision",
      slots: [{ name: "Increase" }, { name: "No change" }, { name: "Decrease" }],
    });
  });

  it("在协议边界排除 question 的 fallback outcome", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            {
              outcome: 7001,
              name: "Named",
              description: "",
              sideSpecs: [{ name: "Yes" }, { name: "No" }],
              quoteToken: "USDC",
            },
            {
              outcome: 7002,
              name: "Fallback",
              description: "",
              sideSpecs: [{ name: "Yes" }, { name: "No" }],
              quoteToken: "USDC",
            },
          ],
          questions: [
            {
              question: 7,
              name: "Fixture?",
              description: "",
              fallbackOutcome: 7002,
              namedOutcomes: [7001, 7002],
              settledNamedOutcomes: [],
            },
          ],
        }),
      allMids: () => Promise.resolve({ "#70010": "0.4", "#70020": "0.9" }),
      spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    } as unknown as InfoClient;

    const questions = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    expect(questions[0]?.slots.map((slot) => slot.outcomeId)).toEqual([7001]);
    expect(questions[0]?.slots[0]?.sides).toEqual([
      { binarySide: 0, side: "yes", token: 70010, label: "Yes" },
      { binarySide: 1, side: "no", token: 70011, label: "No" },
    ]);
  });

  it("recurring slot 按 outcome description index 绑定而非 namedOutcomes 位置", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            { outcome: 1, name: "Recurring Named Outcome", description: "index:0", sideSpecs: [] },
            { outcome: 2, name: "Recurring Named Outcome", description: "index:1", sideSpecs: [] },
            { outcome: 3, name: "Recurring Named Outcome", description: "index:2", sideSpecs: [] },
          ],
          questions: [
            {
              question: 12,
              name: "Recurring",
              description: "class:priceBucket|underlying:BTC|priceThresholds:100,200|period:1d",
              fallbackOutcome: 99,
              namedOutcomes: [3, 1, 2],
              settledNamedOutcomes: [],
            },
          ],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    } as unknown as InfoClient;

    const questions = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    expect(questions[0]?.slots.map((slot) => slot.name)).toEqual([
      "Above 200",
      "Below 100",
      "100 to 200",
    ]);
    expect(questions[0]?.settlementDetails).toEqual({
      kind: "unavailable",
      title: "BTC price range?",
    });
  });

  it("在 ACL 边界把 recurring index 与 sideSpecs 归一化为完整结算详情", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            {
              outcome: 1,
              name: "Recurring Named Outcome",
              description: "index:2",
              sideSpecs: [{ name: "Yes" }, { name: "No" }],
            },
            {
              outcome: 2,
              name: "Recurring Named Outcome",
              description: "index:0",
              sideSpecs: [{ name: "Yes" }, { name: "No" }],
            },
            {
              outcome: 3,
              name: "Recurring Named Outcome",
              description: "index:1",
              sideSpecs: [{ name: "Yes" }, { name: "No" }],
            },
          ],
          questions: [
            {
              question: 13,
              name: "Recurring",
              description:
                "class:priceBucket|underlying:BTC|expiry:20260826-0600|priceThresholds:100,200|period:1d",
              fallbackOutcome: 99,
              namedOutcomes: [1, 2, 3],
              settledNamedOutcomes: [],
            },
          ],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () => Promise.resolve([{ tokens: [], universe: [] }, []]),
    } as unknown as InfoClient;

    const questions = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    expect(questions[0]?.settlementDetails).toMatchObject({
      kind: "available",
      rules: [{ label: "Below 100-Yes" }, { label: "100 to 200-Yes" }, { label: "Above 200-Yes" }],
    });
  });

  it("Yes / No 两侧 24h quote volume 各自投影（官方 Volume 是双边合计）", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            { outcome: 1, name: "A", description: "", sideSpecs: [] },
            { outcome: 2, name: "B", description: "", sideSpecs: [] },
          ],
          questions: [
            {
              question: 10,
              name: "Two sided volume",
              description: "",
              fallbackOutcome: 9,
              namedOutcomes: [1, 2],
              settledNamedOutcomes: [],
            },
          ],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () =>
        Promise.resolve([
          { tokens: [], universe: [] },
          [
            { coin: "#10", dayNtlVlm: "166.15" },
            { coin: "#11", dayNtlVlm: "85.85" },
            { coin: "#20", dayNtlVlm: "9.5" },
            { coin: "#21", dayNtlVlm: "invalid" },
          ],
        ]),
    } as unknown as InfoClient;

    const markets = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    expect(
      markets[0]?.slots.map((slot) => [
        slot.outcomeId,
        slot.volume24h?.toString(),
        slot.noVolume24h?.toString(),
      ]),
    ).toEqual([
      [1, "166.15", "85.85"],
      [2, "9.5", "0"],
    ]);
  });

  it("未平仓名义额把 fallback 腿一并算进去（漏算会系统性偏低）", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            { outcome: 1, name: "A", description: "", sideSpecs: [] },
            { outcome: 2, name: "Settled", description: "", sideSpecs: [] },
            { outcome: 3, name: "Fallback", description: "", sideSpecs: [] },
          ],
          questions: [
            {
              question: 10,
              name: "Open interest fixture",
              description: "",
              fallbackOutcome: 3,
              namedOutcomes: [1, 2, 3],
              settledNamedOutcomes: [2],
            },
          ],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () =>
        Promise.resolve([
          { tokens: [], universe: [] },
          [
            { coin: "#10", circulatingSupply: "100", markPx: "0.6" },
            { coin: "#11", circulatingSupply: "100", markPx: "0.4" },
            // 已结算腿在 wire 上供应恒 0 —— 算进来也贡献 0。
            { coin: "#20", circulatingSupply: "0", markPx: "1" },
            { coin: "#21", circulatingSupply: "0", markPx: "0" },
            // fallback 腿：漏算就会少这 50。
            { coin: "#30", circulatingSupply: "50", markPx: "0.5" },
            { coin: "#31", circulatingSupply: "50", markPx: "0.5" },
          ],
        ]),
    } as unknown as InfoClient;

    const markets = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    // 只算 active named 腿 = 100；含 fallback = 150。判别样本见下一条。
    expect(markets[0]?.openInterest?.toFixed(2)).toBe("150.00");
  });

  it("判别样本：同一份 wire 抽掉 fallback 腿的 ctx 只剩 100（两者必须不同）", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [
            { outcome: 1, name: "A", description: "", sideSpecs: [] },
            { outcome: 3, name: "Fallback", description: "", sideSpecs: [] },
          ],
          questions: [
            {
              question: 10,
              name: "Open interest fixture",
              description: "",
              fallbackOutcome: 3,
              namedOutcomes: [1, 3],
              settledNamedOutcomes: [],
            },
          ],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () =>
        Promise.resolve([
          { tokens: [], universe: [] },
          [
            { coin: "#10", circulatingSupply: "100", markPx: "0.6" },
            { coin: "#11", circulatingSupply: "100", markPx: "0.4" },
            // fallback 腿（#30 / #31）这次没有 ctx —— 它就是上一条里那 50 的来源。
          ],
        ]),
    } as unknown as InfoClient;

    const markets = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    expect(markets[0]?.openInterest?.toFixed(2)).toBe("100.00");
  });

  it("standalone outcome 的未平仓名义额只算它自己两侧", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [{ outcome: 7, name: "Standalone", description: "", sideSpecs: [] }],
          questions: [],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () =>
        Promise.resolve([
          { tokens: [], universe: [] },
          [
            { coin: "#70", circulatingSupply: "431", markPx: "0.66356" },
            { coin: "#71", circulatingSupply: "431", markPx: "0.33644" },
          ],
        ]),
    } as unknown as InfoClient;

    const markets = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    expect(markets[0]?.openInterest?.toFixed(2)).toBe("431.00");
  });

  it("wire 缺 circulatingSupply / markPx 时该侧贡献 0，不产出 NaN", async () => {
    const infoClient = {
      outcomeMeta: () =>
        Promise.resolve({
          outcomes: [{ outcome: 7, name: "Standalone", description: "", sideSpecs: [] }],
          questions: [],
        }),
      allMids: () => Promise.resolve({}),
      spotMetaAndAssetCtxs: () =>
        Promise.resolve([
          { tokens: [], universe: [] },
          [{ coin: "#70", circulatingSupply: "invalid", markPx: "0.5" }],
        ]),
    } as unknown as InfoClient;

    const markets = await new OutcomeInfoRepository(infoClient).getOutcomeBrowseMarkets();

    expect(markets[0]?.openInterest?.toFixed(2)).toBe("0.00");
  });
});
