// 浏览页筛选 / 排序 / 分段投影（SIGLA-2165）。判官：设计规格
// `docs/specs/2026-11-08-outcome-browse-design.md` §3 / §7。
// 覆盖：空分类隐藏、零成交默认隐藏、三种排序、All 分段截断、Hero、即将到期、搜索 / deployer 组合。
import type { InfoClient } from "@nktkas/hyperliquid";
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { RawInfoRequester } from "@sigla/shared-kernel";

import type { OutcomeCategory } from "../../domain/metadata/outcomeCategory";
import outcomeMeta from "../../infrastructure/__fixtures__/mainnet-outcomeMeta.2026-10-04.json";
import feedOrder from "../../infrastructure/__fixtures__/mainnet-outcomesFeedOrder.2026-10-04.json";
import outcomeTemplates from "../../infrastructure/__fixtures__/mainnet-outcomeTemplates.2026-10-04.json";
import perpCategories from "../../infrastructure/__fixtures__/mainnet-perpCategories.2026-10-04.json";
import { OutcomeInfoRepository } from "../../infrastructure/OutcomeInfoRepository";
import { filterOutcomeCards, projectOutcomeBrowse, rankOutcomeCards } from "./outcomeBrowse";
import { projectOutcomeCard, type OutcomeCard } from "./outcomeCard";

const bn = (value: string | number) => new BigNumber(value);

const NOW = 1_000_000;

interface CardSpec {
  readonly title: string;
  readonly questionId: number;
  readonly categoryKey: OutcomeCategory;
  readonly venue?: string;
  readonly settlesAt?: number;
  readonly leadingChance?: BigNumber;
  /** `null` = 成交未知（实时数据未到）；缺省 = 0。 */
  readonly feedVolume24h?: BigNumber | null;
  readonly selectorVolume24h?: BigNumber | null;
  readonly searchTerms?: ReadonlyArray<string>;
}

/** 只构造投影读取的字段；其余用稳定的空值，避免与卡片投影测试重复铺陈。 */
function makeCard(spec: CardSpec): OutcomeCard {
  return {
    identity: { kind: "question", questionId: spec.questionId },
    identityKey: `question:${spec.questionId}`,
    title: spec.title,
    icon: undefined,
    categoryKey: spec.categoryKey,
    ...(spec.venue === undefined ? {} : { venue: spec.venue }),
    ...(spec.settlesAt === undefined ? {} : { settlesAt: spec.settlesAt }),
    isBinary: false,
    isYesNoBinary: false,
    outcomeCount: 1,
    selectorVolume24h:
      spec.selectorVolume24h === null ? undefined : (spec.selectorVolume24h ?? bn(0)),
    openInterest: bn(0),
    feedVolume24h: spec.feedVolume24h === null ? undefined : (spec.feedVolume24h ?? bn(0)),
    searchTerms: spec.searchTerms ?? [spec.title],
    rows: [],
    chanceSummary: { kind: "yesNo", yesChance: spec.leadingChance },
  };
}

// 构造用例：crypto 4 张（含一张零成交）、economics / tradfi / sports 各若干；other 无卡。
const CARDS: ReadonlyArray<OutcomeCard> = [
  makeCard({
    title: "BTC above 100k",
    questionId: 1,
    categoryKey: "crypto",
    venue: "out",
    settlesAt: NOW + 3_000,
    leadingChance: bn("0.4"),
    feedVolume24h: bn("100.5"),
    selectorVolume24h: bn("150.75"),
  }),
  makeCard({
    title: "ETH above 5k",
    questionId: 2,
    categoryKey: "crypto",
    venue: "out",
    settlesAt: NOW + 1_000,
    leadingChance: bn("0.7"),
    feedVolume24h: bn("200.25"),
    selectorVolume24h: bn("250.5"),
  }),
  makeCard({
    title: "SOL above 300",
    questionId: 3,
    categoryKey: "crypto",
    venue: "out",
    settlesAt: NOW + 2_000,
    feedVolume24h: bn("50"),
    selectorVolume24h: bn("80"),
  }),
  makeCard({
    title: "Zero volume market",
    questionId: 4,
    categoryKey: "crypto",
    venue: "out",
    settlesAt: NOW + 500,
    feedVolume24h: bn(0),
    selectorVolume24h: bn(0),
  }),
  makeCard({
    title: "Fed decision",
    questionId: 5,
    categoryKey: "economics",
    venue: "skew",
    leadingChance: bn("0.9"),
    feedVolume24h: bn("300"),
    selectorVolume24h: bn("400"),
  }),
  makeCard({
    title: "Super Bowl winner",
    questionId: 6,
    categoryKey: "sports",
    venue: "txyz",
    settlesAt: NOW - 1,
    leadingChance: bn("0.2"),
    feedVolume24h: bn("10"),
    selectorVolume24h: bn("20"),
  }),
  makeCard({
    title: "World Series winner",
    questionId: 7,
    categoryKey: "sports",
    venue: "txyz",
    settlesAt: NOW + 1_500,
    leadingChance: bn("0.1"),
    feedVolume24h: bn("5"),
    selectorVolume24h: bn("9"),
  }),
  makeCard({
    title: "Unknown volume market",
    questionId: 8,
    categoryKey: "tradfi",
    feedVolume24h: null,
    selectorVolume24h: null,
  }),
];

describe("filterOutcomeCards", () => {
  it("默认剔除零成交（全部结果 24h 合计为 0），打开 hideEmpty 后出现", () => {
    expect(filterOutcomeCards(CARDS).map((card) => card.title)).toEqual([
      "BTC above 100k",
      "ETH above 5k",
      "SOL above 300",
      "Fed decision",
      "Super Bowl winner",
      "World Series winner",
      "Unknown volume market",
    ]);
    expect(filterOutcomeCards(CARDS, { hideEmpty: false })).toHaveLength(CARDS.length);
  });

  it("成交未知（实时数据未到）不当 0 用，默认保留", () => {
    expect(filterOutcomeCards(CARDS).some((card) => card.title === "Unknown volume market")).toBe(
      true,
    );
  });

  it("side 0 无量、side 1 有量：不按零成交隐藏（与卡片展示同源 selectorVolume24h，SIGLA-2175）", () => {
    const card = makeCard({
      title: "No-side only",
      questionId: 31,
      categoryKey: "crypto",
      feedVolume24h: bn(0),
      selectorVolume24h: bn("42"),
    });

    expect(filterOutcomeCards([card])).toEqual([card]);
  });

  it("搜索 / 分类 / deployer 组合过滤", () => {
    expect(
      filterOutcomeCards(CARDS, { category: "crypto", venue: "out", query: "  eth " }).map(
        (card) => card.title,
      ),
    ).toEqual(["ETH above 5k"]);

    expect(filterOutcomeCards(CARDS, { category: "sports", venue: "out" })).toEqual([]);
  });
});

describe("rankOutcomeCards", () => {
  it("成交量降序，金融值全程 BigNumber 比较（不落 Number）", () => {
    const high = makeCard({
      title: "High",
      questionId: 21,
      categoryKey: "crypto",
      feedVolume24h: bn("123456789012345678.123456789"),
    });
    const low = makeCard({
      title: "Low",
      questionId: 22,
      categoryKey: "crypto",
      feedVolume24h: bn("123456789012345678.123456788"),
    });

    expect(rankOutcomeCards([low, high], "volume", NOW).map((card) => card.title)).toEqual([
      "High",
      "Low",
    ]);
  });

  it("即将到期升序：无 settlesAt 与已过期排末尾", () => {
    expect(rankOutcomeCards(CARDS, "endingSoon", NOW).map((card) => card.title)).toEqual([
      "Zero volume market", // NOW + 500（排序不剔除零成交）
      "ETH above 5k", // NOW + 1000
      "World Series winner", // NOW + 1500
      "SOL above 300", // NOW + 2000
      "BTC above 100k", // NOW + 3000
      "Fed decision", // 无 settlesAt（id 5）
      "Super Bowl winner", // 已过期（id 6）
      "Unknown volume market", // 无 settlesAt（id 8）
    ]);
  });

  it("概率按领先项降序，缺概率沉底", () => {
    expect(rankOutcomeCards(CARDS, "probability", NOW).map((card) => card.title)).toEqual([
      "Fed decision", // 0.9
      "ETH above 5k", // 0.7
      "BTC above 100k", // 0.4
      "Super Bowl winner", // 0.2
      "World Series winner", // 0.1
      "SOL above 300", // 缺概率（id 3）
      "Zero volume market", // 缺概率（id 4）
      "Unknown volume market", // 缺概率（id 8）
    ]);
  });
});

describe("projectOutcomeBrowse", () => {
  it("All 视图：按分类分段、每段截前 N 张并标记还有更多；空分类不出段", () => {
    const projection = projectOutcomeBrowse({
      cards: CARDS,
      now: NOW,
      sectionLimit: 2,
    });

    expect(projection.kind).toBe("all");
    if (projection.kind !== "all") return;

    expect(projection.visibleCategories).toEqual(["crypto", "economics", "tradfi", "sports"]);
    expect(projection.sections.map((section) => section.category)).toEqual([
      "crypto",
      "economics",
      "tradfi",
      "sports",
    ]);
    expect(
      projection.sections.map((section) => ({
        category: section.category,
        titles: section.cards.map((card) => card.title),
        hasMore: section.hasMore,
      })),
    ).toEqual([
      {
        category: "crypto",
        titles: ["ETH above 5k", "BTC above 100k"],
        hasMore: true,
      },
      { category: "economics", titles: ["Fed decision"], hasMore: false },
      { category: "tradfi", titles: ["Unknown volume market"], hasMore: false },
      { category: "sports", titles: ["Super Bowl winner", "World Series winner"], hasMore: false },
    ]);
  });

  it("All 视图另发布当前条件下的全量有序列表（平铺渲染用，不截断）", () => {
    const projection = projectOutcomeBrowse({
      cards: CARDS,
      now: NOW,
      sort: "endingSoon",
      sectionLimit: 1,
    });

    expect(projection.kind).toBe("all");
    if (projection.kind !== "all") return;
    expect(projection.cards.map((card) => card.title)).toEqual(
      rankOutcomeCards(filterOutcomeCards(CARDS), "endingSoon", NOW).map((card) => card.title),
    );
    expect(projection.cards).toHaveLength(filterOutcomeCards(CARDS).length);
  });

  it("Hero = 成交量最高的市场", () => {
    const projection = projectOutcomeBrowse({ cards: CARDS, now: NOW });

    expect(projection.kind === "all" ? projection.hero?.title : undefined).toBe("Fed decision");
  });

  it("即将到期只含有 settlesAt 且未过期的市场，按结算时间升序", () => {
    const projection = projectOutcomeBrowse({ cards: CARDS, now: NOW });

    expect(
      projection.kind === "all" ? projection.endingSoon.map((card) => card.title) : [],
    ).toEqual(["ETH above 5k", "World Series winner", "SOL above 300", "BTC above 100k"]);
  });

  it("零成交默认不出现在分段 / Hero / 即将到期里；打开开关后回归", () => {
    const projection = projectOutcomeBrowse({
      cards: CARDS,
      now: NOW,
      filters: { hideEmpty: false },
      sectionLimit: 10,
    });

    expect(projection.kind).toBe("all");
    if (projection.kind !== "all") return;

    const crypto = projection.sections.find((section) => section.category === "crypto");
    expect(crypto?.cards.map((card) => card.title)).toContain("Zero volume market");
    expect(projection.endingSoon.map((card) => card.title)).toContain("Zero volume market");
  });

  it("单分类视图返回全量有序列表，不截断", () => {
    const projection = projectOutcomeBrowse({
      cards: CARDS,
      now: NOW,
      filters: { category: "crypto" },
      sort: "endingSoon",
      sectionLimit: 1,
    });

    expect(projection.kind).toBe("category");
    if (projection.kind !== "category") return;
    expect(projection.category).toBe("crypto");
    expect(projection.cards.map((card) => card.title)).toEqual([
      "ETH above 5k",
      "SOL above 300",
      "BTC above 100k",
    ]);
    expect(projection).not.toHaveProperty("hero");
    expect(projection).not.toHaveProperty("sections");
  });

  it("可见分类忽略 category 筛选、deployer 选项忽略 venue 筛选，但都尊重其他条件", () => {
    const byCategory = projectOutcomeBrowse({
      cards: CARDS,
      now: NOW,
      filters: { category: "crypto" },
    });
    expect(byCategory.visibleCategories).toEqual(["crypto", "economics", "tradfi", "sports"]);

    const byVenue = projectOutcomeBrowse({
      cards: CARDS,
      now: NOW,
      filters: { venue: "out" },
    });
    expect(byVenue.visibleCategories).toEqual(["crypto"]);
    expect(byVenue.venues).toEqual(["out", "skew", "txyz"]);
  });

  it("deployer 选项按分类收窄，但不因 venue 筛选塌缩成自身", () => {
    const projection = projectOutcomeBrowse({
      cards: CARDS,
      now: NOW,
      filters: { category: "crypto", venue: "out" },
    });

    expect(projection.venues).toEqual(["out"]);
  });
});

// —— mainnet 2026-10-04 快照回放：真实分类 / 成交量 / deployer 下的投影 ——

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

describe("projectOutcomeBrowse（mainnet 快照）", () => {
  it("零成交默认隐藏，可见分类与分段只含有内容的市场", async () => {
    const cards = await mainnetCards();
    const now = Date.parse(feedOrder.capturedAt);
    const projection = projectOutcomeBrowse({ cards, now });

    expect(projection.kind).toBe("all");
    if (projection.kind !== "all") return;

    const visible = filterOutcomeCards(cards);
    expect(visible.length).toBeGreaterThan(0);
    expect(filterOutcomeCards(cards, { hideEmpty: false }).length).toBeGreaterThan(visible.length);

    // 默认投影下每个展示的市场都有真实成交（未知成交不当 0）。
    for (const card of visible) {
      expect(card.selectorVolume24h?.isZero() ?? false).toBe(false);
    }

    const categoriesWithCards = new Set(visible.map((card) => card.categoryKey));
    expect(projection.visibleCategories).toEqual(
      ["crypto", "economics", "tradfi", "sports", "other"].filter((category) =>
        categoriesWithCards.has(category as OutcomeCategory),
      ),
    );

    for (const section of projection.sections) {
      expect(section.cards.length).toBeLessThanOrEqual(3);
      expect(section.cards.length).toBeGreaterThan(0);
      const allInSection = visible.filter((card) => card.categoryKey === section.category);
      expect(section.hasMore).toBe(allInSection.length > section.cards.length);
    }

    expect(projection.hero).not.toBeNull();
    const topVolume = visible
      .map((card) => card.feedVolume24h)
      .reduce<BigNumber | undefined>(
        (max, volume) =>
          volume === undefined ? max : max === undefined || volume.gt(max) ? volume : max,
        undefined,
      );
    expect(projection.hero?.feedVolume24h?.toString()).toBe(topVolume?.toString());

    expect(projection.venues).toEqual([...projection.venues].sort((a, b) => a.localeCompare(b)));
  });
});
