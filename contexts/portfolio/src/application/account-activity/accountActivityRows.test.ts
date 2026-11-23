import { describe, expect, it } from "vitest";

import type { OutcomeBrowseMarket } from "@sigla/outcome";
import { OutcomeFill, OutcomeHistoricalOrder, OutcomeMarket } from "@sigla/outcome/testing";
import { Fill, fundingEventFromDto, HistoricalOrder, PerpMarket } from "@sigla/perps/testing";

import {
  accountActivityTableMarketLabel,
  indexOutcomeMarketsByCoin,
  projectFillRows,
  projectFundingRows,
  projectHistoricalOrderRows,
  projectSourcedFundingRows,
  unresolvedOutcomeIds,
  withOutcomeFallbackEntries,
  type AccountActivityMarketMaps,
} from "./accountActivityRows";

const perpMarket = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const outcomeMarket = new OutcomeMarket({
  outcomeId: 10,
  name: "Candidate",
  questionName: "Election",
  quoteToken: "USDC",
  szDecimals: 1,
  minNotional: 10,
});
const maps: AccountActivityMarketMaps = {
  perpByCoin: new Map([[perpMarket.coin, perpMarket]]),
  spotByCoin: new Map(),
  outcomeByCoin: new Map([
    [
      outcomeMarket.yesCoin,
      { market: outcomeMarket, side: "yes", label: "Election · Yes", unit: "Candidate-Yes" },
    ],
    [
      outcomeMarket.noCoin,
      { market: outcomeMarket, side: "no", label: "Election · No", unit: "Candidate-No" },
    ],
  ]),
};

function perpFill(timestamp: number, fee = "0", builderFee?: string): Fill {
  return new Fill({
    oid: 1,
    tid: 1,
    coin: "ETH",
    side: "buy",
    price: "1",
    size: "1",
    timestamp,
    fee,
    ...(builderFee === undefined ? {} : { builderFee }),
    closedPnl: "0",
    hash: "0x1",
  });
}

function outcomeFill(coin: string, tid: number, timestamp: number): OutcomeFill {
  return new OutcomeFill({
    oid: tid,
    tid,
    coin,
    side: "buy",
    price: "0.5",
    size: "1",
    timestamp,
    crossed: false,
    fee: "0",
    feeToken: "USDC",
    closedPnl: "0",
    hash: "0x1",
  });
}

describe("projectFillRows", () => {
  it("跨 context 按时间全局倒序，并让 Outcome Yes/No 共用 active market identity", () => {
    const rows = projectFillRows(
      [perpFill(100)],
      [],
      [outcomeFill(outcomeMarket.yesCoin, 2, 300), outcomeFill(outcomeMarket.noCoin, 3, 200)],
      maps,
    );

    expect(rows.map((row) => row.fill.timestamp)).toEqual([300, 200, 100]);
    expect(rows.slice(0, 2).map((row) => row.marketKey)).toEqual(["outcome:10", "outcome:10"]);
  });

  it("保留已含 builderFee 的 wire fee 语义", () => {
    const [row] = projectFillRows([perpFill(100, "0.181849", "0.09571")], [], [], maps);

    expect(row?.fill.totalFee.toFixed()).toBe("0.181849");
  });
});

describe("projectHistoricalOrderRows", () => {
  it("跨 context 按状态时间全局倒序", () => {
    const perpOrder = new HistoricalOrder({
      oid: 1,
      coin: "ETH",
      side: "buy",
      limitPrice: "1",
      size: "1",
      originalSize: "1",
      timestamp: 1,
      orderType: "Limit",
      reduceOnly: false,
      triggerCondition: "N/A",
      triggerPrice: "0",
      tif: "Gtc",
      isPositionTpsl: false,
      status: "open",
      statusTimestamp: 100,
    });
    const outcomeOrder = new OutcomeHistoricalOrder({
      oid: 2,
      coin: outcomeMarket.yesCoin,
      side: "buy",
      limitPrice: "0.5",
      size: "1",
      originalSize: "1",
      timestamp: 2,
      orderType: "Limit",
      status: "open",
      statusTimestamp: 200,
    });

    const rows = projectHistoricalOrderRows([perpOrder], [], [outcomeOrder], maps);
    expect(rows.map((row) => row.order.statusTimestamp)).toEqual([200, 100]);
  });
});

describe("outcome 市场索引（SIGLA-1247）", () => {
  const slot = (outcomeId: number, name: string) => ({
    outcomeId,
    name,
    quoteToken: "USDC",
  });
  const standalone = {
    identity: { kind: "standalone", outcomeId: 15417 },
    outcomeId: 15417,
    name: "NFL Preseason Week 3: ATL vs MIA",
    slots: [slot(15417, "ATL vs MIA")],
  } as unknown as OutcomeBrowseMarket;
  const question = {
    identity: { kind: "question", questionId: 1 },
    name: "Election",
    slots: [slot(10, "Candidate")],
  } as unknown as OutcomeBrowseMarket;

  it("standalone 与 question 都入索引，yes / no 两个 coin 都在", () => {
    const index = indexOutcomeMarketsByCoin([question, standalone]);

    expect(index.get("#154170")?.side).toBe("yes");
    expect(index.get("#154171")?.side).toBe("no");
    expect(index.get("#154170")?.label).toBe("NFL Preseason Week 3: ATL vs MIA");
    expect(index.get("#100")?.label).toBe("Election · Candidate");
  });

  it("已结算回查得到的市场合并后，其 fill 不再被丢", () => {
    const settled = {
      identity: { kind: "standalone", outcomeId: 11569 },
      outcomeId: 11569,
      name: "US Midterms 2026 House Control",
      slots: [slot(11569, "Democrats")],
    } as unknown as OutcomeBrowseMarket;
    const universe = indexOutcomeMarketsByCoin([standalone]);
    expect(unresolvedOutcomeIds(["#115690", "#115691", "#154170"], universe)).toEqual([11569]);

    const merged = new Map([...universe, ...indexOutcomeMarketsByCoin([settled])]);
    const rows = projectFillRows(
      [],
      [],
      [outcomeFill("#115690", 1, 10), outcomeFill("#154171", 2, 20)],
      { ...maps, outcomeByCoin: merged },
    );
    expect(rows.map((row) => row.marketLabel)).toEqual([
      "NFL Preseason Week 3: ATL vs MIA",
      "US Midterms 2026 House Control",
    ]);
  });

  it("回查失败退化成以 outcomeId 为名的行，不丢", () => {
    const coins = ["#115690", "#115691"];
    const index = withOutcomeFallbackEntries(new Map(), coins);
    const rows = projectFillRows(
      [],
      [],
      coins.map((coin, i) => outcomeFill(coin, i, i)),
      {
        ...maps,
        outcomeByCoin: index,
      },
    );

    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.marketLabel === "Outcome 11569")).toBe(true);
    expect(rows.every((row) => row.type === "outcomes")).toBe(true);
  });
});

describe("资金费行身份", () => {
  const event = (szi: string) =>
    fundingEventFromDto({
      time: 1_791_169_200_006,
      coin: "ETH",
      usdc: "-0.5",
      szi,
      fundingRate: "0.0000125",
    });

  it("单账户：行身份 = 每币每整点一条", () => {
    const rows = projectFundingRows([event("1")], maps.perpByCoin);
    expect(rows.map((row) => row.id)).toEqual(["1791169200006-ETH"]);
  });

  it("多账户合并：同币同刻两条腿各一行、身份带来源账户；join 不上市场的丢掉，次序不变", () => {
    const rows = projectSourcedFundingRows(
      [
        { source: "0xc1", event: event("75047") },
        { source: "0xc2", event: event("-64342") },
        {
          source: "0xc2",
          event: fundingEventFromDto({
            time: 1,
            coin: "NOPE",
            usdc: "0",
            szi: "1",
            fundingRate: "0",
          }),
        },
      ],
      maps.perpByCoin,
    );
    expect(rows.map((row) => [row.id, row.side])).toEqual([
      ["0xc1:1791169200006-ETH", "buy"],
      ["0xc2:1791169200006-ETH", "sell"],
    ]);
  });
});

describe("accountActivityTableMarketLabel（SIGLA-992）", () => {
  it("perps 行对齐官方表只印 coin；共享 marketLabel 不变", () => {
    const [row] = projectFillRows([perpFill(1)], [], [], maps);
    expect(row?.marketLabel).toBe("ETH-USDC");
    expect(row && accountActivityTableMarketLabel(row)).toBe("ETH");
  });

  it("HIP-3 perps 行保留 dex 前缀（前缀是 HL 一等标识）", () => {
    const hip3 = new PerpMarket({
      coin: "xyz:NVDA",
      assetIndex: 110000,
      szDecimals: 3,
      maxLeverage: 10,
      onlyIsolated: true,
      isDelisted: false,
      perpDex: "xyz",
    });
    expect(accountActivityTableMarketLabel({ type: "perps", market: hip3 })).toBe("xyz:NVDA");
  });

  it("spot / outcome 行沿用 marketLabel", () => {
    expect(accountActivityTableMarketLabel({ type: "spot", marketLabel: "HYPE/USDC" })).toBe(
      "HYPE/USDC",
    );
    const [row] = projectFillRows([], [], [outcomeFill(outcomeMarket.yesCoin, 2, 1)], maps);
    expect(row && accountActivityTableMarketLabel(row)).toBe("Election · Yes");
  });
});
