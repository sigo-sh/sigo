import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import { projectTrendingView } from "@sigla/prediction/shell";
import { OutcomeToken, PredictionEvent, PredictionMarket } from "@sigla/prediction/testing";
import { DEFAULT_NUMBER_FORMAT, numberFormatConfig } from "@sigla/shared-kernel";

import type { MultiOutcomeRow, PriceHistorySeries } from "../../index";
import {
  filterCardsByQuery,
  formatVolume,
  mergeSeriesRows,
  splitTopOutcomes,
} from "./predictionFormat";

const row = (title: string, chance: string): MultiOutcomeRow => ({
  marketId: title,
  yesTokenId: `${title}-yes`,
  title,
  chance: new BigNumber(chance),
  paletteIndex: 0,
});

describe("splitTopOutcomes — top-N + '+N more' 计数", () => {
  it("超出 limit → 展示前 N，剩余进 moreCount", () => {
    const { shown, moreCount } = splitTopOutcomes(
      [row("a", "0.5"), row("b", "0.3"), row("c", "0.15"), row("d", "0.05")],
      2,
    );
    expect(shown.map((o) => o.title)).toEqual(["a", "b"]);
    expect(moreCount).toBe(2);
  });

  it("恰好 limit → moreCount = 0（不显示 '+N more'）", () => {
    const { shown, moreCount } = splitTopOutcomes([row("a", "0.6"), row("b", "0.4")], 2);
    expect(shown).toHaveLength(2);
    expect(moreCount).toBe(0);
  });

  it("少于 limit → 全展示，moreCount 不为负", () => {
    const { shown, moreCount } = splitTopOutcomes([row("a", "1")], 2);
    expect(shown).toHaveLength(1);
    expect(moreCount).toBe(0);
  });

  it("吃 limit 参数：头条横幅传 4（与卡片的 2 同物种，不新造领域概念）", () => {
    const outcomes = [
      row("a", "0.5"),
      row("b", "0.3"),
      row("c", "0.1"),
      row("d", "0.06"),
      row("e", "0.04"),
    ];
    const { shown, moreCount } = splitTopOutcomes(outcomes, 4);

    // 上限 4 严格生效——20+ 腿的事件不会发 20+ 个历史请求
    expect(shown.map((o) => o.title)).toEqual(["a", "b", "c", "d"]);
    expect(moreCount).toBe(1);
  });
});

const seriesOf = (tokenId: string, points: [number, string][]): PriceHistorySeries => ({
  tokenId,
  points: points.map(([t, p]) => ({ t, probability: new BigNumber(p) })),
});

describe("mergeSeriesRows — 多序列图数据整形", () => {
  it("时刻对齐的两条线 → 一行两列", () => {
    const rows = mergeSeriesRows([
      seriesOf("a", [
        [100, "0.5"],
        [200, "0.6"],
      ]),
      seriesOf("b", [
        [100, "0.3"],
        [200, "0.2"],
      ]),
    ]);

    expect(rows).toEqual([
      { t: 100, s0: 0.5, s1: 0.3 },
      { t: 200, s0: 0.6, s1: 0.2 },
    ]);
  });

  it("时刻不对齐 → 按时间戳并集建行、按 t 升序；缺的列**留空不补零**", () => {
    // 补零会把「这条线此刻没数据」画成「概率 0」——那是编造。
    const rows = mergeSeriesRows([seriesOf("a", [[100, "0.5"]]), seriesOf("b", [[50, "0.3"]])]);

    expect(rows).toEqual([
      { t: 50, s1: 0.3 },
      { t: 100, s0: 0.5 },
    ]);
    expect(rows[0]).not.toHaveProperty("s0");
    expect(rows[1]).not.toHaveProperty("s1");
  });

  it("某条取数失败（空点集）→ 其余照出，不塌整块", () => {
    const rows = mergeSeriesRows([seriesOf("ok", [[100, "0.5"]]), seriesOf("failed", [])]);

    expect(rows).toEqual([{ t: 100, s0: 0.5 }]);
  });

  it("全部为空 → 空行集（壳据此省略图，横幅照常渲染）", () => {
    expect(mergeSeriesRows([seriesOf("a", []), seriesOf("b", [])])).toEqual([]);
    expect(mergeSeriesRows([])).toEqual([]);
  });
});

const yesNoMarket = (id: string, groupItemTitle: string | null, yesPrice: string) =>
  new PredictionMarket({
    id,
    conditionId: `0x${id}`,
    groupItemTitle,
    isResolved: false,
    tokens: [
      new OutcomeToken({ clobTokenId: `${id}-y`, label: "Yes", price: yesPrice }),
      new OutcomeToken({ clobTokenId: `${id}-n`, label: "No", price: "0.5" }),
    ],
  });

const eventWith = (id: string, markets: PredictionMarket[]) =>
  new PredictionEvent({
    id,
    slug: id,
    title: id,
    imageUrl: null,
    endDateIso: null,
    volume: 0,
    volume24hr: 0,
    liquidity: 0,
    negRisk: false,
    markets,
  });

// 分流 + 过滤计数的断言归 @sigla/prediction 的 projectTrendingView 领域测试；这里只用它造卡片流。
describe("filterCardsByQuery — 标题大小写不敏感过滤", () => {
  const view = projectTrendingView({
    featured: [],
    events: [
      eventWith("Will BTC hit $100k?", [yesNoMarket("m", null, "0.4")]),
      eventWith("Fed rate decision", [yesNoMarket("m2", null, "0.5")]),
    ],
  });
  // headline 已被剔出 `cards`（票 05）；搜索跨**全部**可渲染卡片，故按页面同款把两者合回来。
  const cards = view.headline ? [view.headline, ...view.cards] : view.cards;

  it("空查询 → 原样返回全部", () => {
    expect(filterCardsByQuery(cards, "")).toBe(cards);
    expect(filterCardsByQuery(cards, "   ")).toBe(cards);
  });

  it("大小写不敏感子串匹配", () => {
    expect(filterCardsByQuery(cards, "btc").map((c) => c.title)).toEqual(["Will BTC hit $100k?"]);
    expect(filterCardsByQuery(cards, "FED").map((c) => c.title)).toEqual(["Fed rate decision"]);
  });

  it("无匹配 → 空数组（页面据此渲空态）", () => {
    expect(filterCardsByQuery(cards, "zzz")).toHaveLength(0);
  });
});

describe("formatVolume — 紧凑美元成交量（SIGLA-1279 数字格式偏好）", () => {
  afterEach(() => numberFormatConfig.set(DEFAULT_NUMBER_FORMAT));

  it("默认档：B/M/K 后缀 + 千分位逗号", () => {
    expect(formatVolume(new BigNumber("1.31e9"))).toBe("$1.3B");
    expect(formatVolume(new BigNumber("25.5e6"))).toBe("$25.5M");
    expect(formatVolume(new BigNumber(12345))).toBe("$12K");
    expect(formatVolume(new BigNumber(50))).toBe("$50");
  });

  it("`1.234,56` 档：B/M 档小数点随偏好换，后缀不动", () => {
    numberFormatConfig.set("1.234,56");
    expect(formatVolume(new BigNumber("1.31e9"))).toBe("$1,3B");
    expect(formatVolume(new BigNumber("25.5e6"))).toBe("$25,5M");
    // K / 裸值两档恒整数（toFixed(0)，缩放后必 <1000）：没有小数点可换、也凑不出千分位，逐字不变。
    expect(formatVolume(new BigNumber(12345))).toBe("$12K");
    expect(formatVolume(new BigNumber(50))).toBe("$50");
  });
});

describe("共用格式化（SIG-160 自 mobile 并入）", () => {
  it("formatChancePercent / formatCents / formatChanceCents 取整", async () => {
    const { formatChancePercent, formatCents, formatChanceCents } =
      await import("./predictionFormat");
    expect(formatChancePercent(new BigNumber("0.545"))).toBe("55%");
    expect(formatCents(new BigNumber("54"))).toBe("54¢");
    expect(formatChanceCents(new BigNumber("0.54"))).toBe("54¢");
  });

  it("formatEndDate 恒用格里高利历：th-TH 不渲佛历年份，非法 / 空 → null", async () => {
    const { formatEndDate } = await import("./predictionFormat");
    expect(formatEndDate(null, "en-US")).toBeNull();
    expect(formatEndDate("not-a-date", "en-US")).toBeNull();
    expect(formatEndDate("2026-09-30T12:00:00Z", "th-TH")).not.toContain("2569");
  });

  it("分类清单：Trending 打头，registrySurfaceKey 对 trending 返回 null", async () => {
    const { PREDICTION_CATEGORIES, registrySurfaceKey } = await import("./predictionCategories");
    expect(PREDICTION_CATEGORIES[0]).toBe("trending");
    expect(registrySurfaceKey("trending")).toBeNull();
    expect(registrySurfaceKey("politics")).toBe("politics");
  });
});
