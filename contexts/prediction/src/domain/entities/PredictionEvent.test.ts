import { describe, expect, it } from "vitest";

import { OutcomeToken } from "./OutcomeToken";
import { PredictionEvent, type PredictionEventKind } from "./PredictionEvent";
import { PredictionMarket } from "./PredictionMarket";

const yesNoMarket = (id: string, yes = "0.5") =>
  new PredictionMarket({
    id,
    conditionId: `c-${id}`,
    groupItemTitle: null,
    isResolved: false,
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-y`, label: "Yes", price: yes }),
      new OutcomeToken({ clobTokenId: `${id}-n`, label: "No", price: "0.5" }),
    ],
  });

const teamMarket = (id: string) =>
  new PredictionMarket({
    id,
    conditionId: `c-${id}`,
    groupItemTitle: "Spain",
    isResolved: false,
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-a`, label: "Spain", price: "0.6" }),
      new OutcomeToken({ clobTokenId: `${id}-b`, label: "Brazil", price: "0.4" }),
    ],
  });

const event = (markets: PredictionMarket[]) =>
  new PredictionEvent({
    id: "e1",
    slug: "e-slug",
    title: "Event",
    imageUrl: null,
    endDateIso: null,
    volume: 0,
    volume24hr: 0,
    liquidity: 0,
    negRisk: false,
    markets,
  });

const taggedEvent = (tags: string[]) =>
  new PredictionEvent({
    id: "et",
    slug: "et-slug",
    title: "Tagged",
    imageUrl: null,
    endDateIso: null,
    volume: 0,
    volume24hr: 0,
    liquidity: 0,
    negRisk: false,
    tags,
    markets: [yesNoMarket("m1")],
  });

describe("PredictionEvent.kind", () => {
  const cases: Array<[string, PredictionMarket[], PredictionEventKind]> = [
    ["1 个 Yes/No market → binary", [yesNoMarket("m1")], "binary"],
    ["≥2 且全 Yes/No → multi", [yesNoMarket("m1"), yesNoMarket("m2")], "multi"],
    ["空 markets → unsupported", [], "unsupported"],
    ["单个非-Yes/No market → unsupported", [teamMarket("m1")], "unsupported"],
    [
      "多 market 混入非-Yes/No（异构体育）→ unsupported",
      [yesNoMarket("m1"), teamMarket("m2")],
      "unsupported",
    ],
  ];
  it.each(cases)("%s", (_label, markets, expected) => {
    expect(event(markets).kind).toBe(expected);
  });

  it("binaryMarket：binary 返回唯一 market，非 binary → null", () => {
    expect(event([yesNoMarket("m1")]).binaryMarket?.id).toBe("m1");
    expect(event([yesNoMarket("m1"), yesNoMarket("m2")]).binaryMarket).toBeNull();
    expect(event([teamMarket("m1")]).binaryMarket).toBeNull();
  });

  it("tags 缺省 → 空数组（历史构造点不传 tags）", () => {
    expect(event([yesNoMarket("m1")]).tags).toEqual([]);
  });

  it("event 级 number 财务字段经 safeBN 归一为 BigNumber", () => {
    const e = new PredictionEvent({
      id: "e2",
      slug: "s2",
      title: "  trimmed?  ",
      imageUrl: null,
      endDateIso: null,
      volume: 25500435.887726963,
      volume24hr: 25500435.887726963,
      liquidity: 13719733.23535,
      negRisk: true,
      markets: [yesNoMarket("m1")],
    });
    expect(e.volume24hr.toFixed(2)).toBe("25500435.89");
    expect(e.liquidity.gt(0)).toBe(true);
  });
});

describe("PredictionEvent facet 派生（cadence / coin / marketType）", () => {
  it("单命中：各维返回其 tag slug", () => {
    const e = taggedEvent(["crypto", "bitcoin", "1H", "up-or-down"]);
    expect(e.cadence).toBe("1H");
    expect(e.coin).toBe("bitcoin");
    expect(e.marketType).toBe("up-or-down");
  });

  it("未命中：无对应维 tag → null", () => {
    const e = taggedEvent(["crypto", "crypto-prices"]);
    expect(e.cadence).toBeNull();
    expect(e.coin).toBeNull();
    expect(e.marketType).toBeNull();
  });

  it("cadence 多命中 → 取 canonical 短→长顺序的首个（最短窗口最保守）", () => {
    // 乱序塞入 daily + 15M，应取更短的 15M。
    const e = taggedEvent(["daily", "15M", "crypto"]);
    expect(e.cadence).toBe("15M");
  });

  it("畸形 / 无关 tag 不误命中（slug 精确匹配，非子串）", () => {
    const e = taggedEvent(["bitcoin-etf", "up-or-downish", "4hourly"]);
    expect(e.coin).toBeNull();
    expect(e.marketType).toBeNull();
    expect(e.cadence).toBeNull();
  });

  it("hasTag：整段 slug 命中，不做前缀匹配", () => {
    const e = taggedEvent(["crypto", "pre-market"]);
    expect(e.hasTag("pre-market")).toBe(true);
    expect(e.hasTag("pre")).toBe(false);
  });

  it("🔴 hasTag：大小写不敏感（上游内嵌 slug 与 canonical slug 大小写实测会不一致）", () => {
    // 实测形态：`GET /tags/slug/global-rates` 回 `global-rates`，而挂着它的 event 内嵌 `Global-Rates`。
    // 全等比较会让 `economics/global-rates` 档静默显 0 档 0 卡（票 10 的 0 容差对拍抓到的）。
    const e = taggedEvent(["economy", "Global-Rates"]);
    expect(e.hasTag("global-rates")).toBe(true);
    // 反向也要成立：registry 名册若哪天写成大写，同样认得出。
    expect(taggedEvent(["global-rates"]).hasTag("Global-Rates")).toBe(true);
    // crypto 分类法的 canonical slug 本身是大写的，归一不许把它打掉。
    expect(taggedEvent(["1H"]).hasTag("1H")).toBe(true);
  });
});
