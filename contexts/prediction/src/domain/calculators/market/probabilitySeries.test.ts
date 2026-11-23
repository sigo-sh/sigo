import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { PricePoint } from "../../entities/PricePoint";
import type { DetailOutcomeRow, EventDetailView } from "./eventDetail";
import {
  chartTokenIds,
  nearestPricePoint,
  probabilityAxisMax,
  probabilityAxisTicks,
  probabilityChartMode,
  probabilityTimeExtent,
  projectProbabilitySeries,
} from "./probabilitySeries";

/**
 * 一行 = 一条二元腿（Yes 侧 tokenId = `tokenId`，No 侧 = `${tokenId}-no`）。
 * `paletteIndex` 默认按建行顺序给（= Gamma 原始位次，测色不随名次动时显式传）。
 */
function row(
  tokenId: string,
  label: string,
  chance: string,
  isResolved = false,
  paletteIndex = 0,
): DetailOutcomeRow {
  const price = new BigNumber(chance);
  return {
    marketId: `m-${tokenId}`,
    conditionId: `c-${tokenId}`,
    label,
    tier: null,
    yes: { tokenId, label: "Yes", price, line: null },
    no: {
      tokenId: `${tokenId}-no`,
      label: "No",
      price: new BigNumber(1).minus(price),
      line: null,
    },
    isYesNo: true,
    paletteIndex,
    isResolved,
  };
}

/** 照 `multiRows` 的真实次序：**先按原始位次编号、再按概率降序**。 */
function rowsInGammaOrder(...specs: readonly DetailOutcomeRow[]): DetailOutcomeRow[] {
  return specs
    .map((r, paletteIndex) => ({ ...r, paletteIndex }))
    .sort((a, b) => b.yes.price.comparedTo(a.yes.price) ?? 0);
}

function points(...pairs: readonly (readonly [number, string])[]): PricePoint[] {
  return pairs.map(([t, p]) => ({ t, probability: new BigNumber(p) }));
}

function detailOf(kind: EventDetailView["kind"], outcomes: DetailOutcomeRow[]): EventDetailView {
  const headline = outcomes[0] ?? row("yes", "Yes", "0.5");
  return {
    eventId: "e1",
    slug: "slug",
    title: "T",
    imageUrl: null,
    kind,
    categoryKey: null,
    volume: new BigNumber(0),
    liquidity: new BigNumber(0),
    endDateIso: null,
    commentStream: { kind: "event", id: "e1" },
    commentCount: 0,
    outcomeTokenIndex: new Map(),
    headline,
    outcomes,
  };
}

/** `usePriceHistories` 的返回形状（同序同长）。 */
function historiesOf(
  entries: readonly (readonly [string, PricePoint[]])[],
): { readonly tokenId: string; readonly points: readonly PricePoint[] }[] {
  return entries.map(([tokenId, pts]) => ({ tokenId, points: pts }));
}

describe("chartTokenIds", () => {
  it("binary 只画 Yes 一条线（官方 binary 图就一条）", () => {
    const detail = detailOf("binary", [row("yes", "Yes", "0.24"), row("no", "No", "0.76")]);
    expect(chartTokenIds(detail)).toEqual(["yes"]);
  });

  it("multi 取 top 4——第 5 条被砍（实测 fed-decision 5 市场只画 4 条）", () => {
    const detail = detailOf("multi", [
      row("a", "A", "0.96"),
      row("b", "B", "0.03"),
      row("c", "C", "0.006"),
      row("d", "D", "0.004"),
      row("e", "E", "0.001"),
    ]);
    expect(chartTokenIds(detail)).toEqual(["a", "b", "c", "d"]);
  });

  it("剔除已结算腿——World Cup 场景：已淘汰候选价钉死 0，不该占 top 4 的坑", () => {
    const detail = detailOf("multi", [
      row("spain", "Spain", "0.58"),
      row("argentina", "Argentina", "0.42"),
      row("england", "England", "0", true),
      row("france", "France", "0", true),
      row("brazil", "Brazil", "0", true),
    ]);
    expect(chartTokenIds(detail)).toEqual(["spain", "argentina"]);
  });

  it("剔除已结算后仍补足到 4 条（活跃腿够多时）", () => {
    const detail = detailOf("multi", [
      row("a", "A", "0.5"),
      row("dead", "Dead", "0", true),
      row("b", "B", "0.2"),
      row("c", "C", "0.1"),
      row("d", "D", "0.05"),
      row("e", "E", "0.01"),
    ]);
    expect(chartTokenIds(detail)).toEqual(["a", "b", "c", "d"]);
  });
});

describe("projectProbabilitySeries", () => {
  it("线按概率降序、配色取 paletteIndex，末点即 latest", () => {
    const detail = detailOf("multi", rowsInGammaOrder(row("a", "A", "0.9"), row("b", "B", "0.1")));
    const series = projectProbabilitySeries(
      detail,
      historiesOf([
        ["a", points([1, "0.8"], [2, "0.9"])],
        ["b", points([1, "0.2"], [2, "0.1"])],
      ]),
    );

    expect(series.map((s) => [s.tokenId, s.colorIndex])).toEqual([
      ["a", 0],
      ["b", 1],
    ]);
    expect(series[0]?.latest.toString()).toBe("0.9");
    expect(series[1]?.latest.toString()).toBe("0.1");
  });

  it("**名次交叉不换色**——色绑原始位次非名次（CONTEXT.md §paletteIndex 的存在理由）", () => {
    // 同两条腿、B 反超 A：行序（名次）翻转，但两者的 colorIndex 必须各自不变。
    const detail = detailOf("multi", rowsInGammaOrder(row("a", "A", "0.3"), row("b", "B", "0.7")));
    const series = projectProbabilitySeries(
      detail,
      historiesOf([
        ["a", points([1, "0.3"])],
        ["b", points([1, "0.7"])],
      ]),
    );

    // B 现在排第一（名次变了）……
    expect(series.map((s) => s.tokenId)).toEqual(["b", "a"]);
    // ……但 A 仍拿 0 号色、B 仍拿 1 号色（Gamma 原始位次），没跟着名次换。
    expect(series.find((s) => s.tokenId === "a")?.colorIndex).toBe(0);
    expect(series.find((s) => s.tokenId === "b")?.colorIndex).toBe(1);
  });

  it("无历史点的腿整条剔除——但**其余线不换色**（色绑 paletteIndex 非在场次序）", () => {
    const detail = detailOf("multi", rowsInGammaOrder(row("a", "A", "0.9"), row("b", "B", "0.1")));
    const series = projectProbabilitySeries(
      detail,
      historiesOf([
        ["a", []],
        ["b", points([1, "0.1"])],
      ]),
    );

    expect(series).toHaveLength(1);
    expect(series[0]?.tokenId).toBe("b");
    // b 仍拿 1 号色——不因 a 被剔而补位到 0（否则 a 的数据一到，b 又要换色）。
    expect(series[0]?.colorIndex).toBe(1);
  });

  it("历史缺该腿 → 剔除，不崩", () => {
    const detail = detailOf("binary", [row("yes", "Yes", "0.5")]);
    expect(projectProbabilitySeries(detail, [])).toEqual([]);
  });
});

describe("probabilityChartMode", () => {
  it("按线数分派：1=裸图 / 2=末端标签 / 3~4=图例", () => {
    expect(probabilityChartMode(0)).toBe("bare");
    expect(probabilityChartMode(1)).toBe("bare");
    expect(probabilityChartMode(2)).toBe("endLabels");
    expect(probabilityChartMode(3)).toBe("legend");
    expect(probabilityChartMode(4)).toBe("legend");
  });
});

describe("probabilityAxisMax", () => {
  function seriesOf(...values: readonly string[]) {
    return [
      {
        tokenId: "t",
        label: "L",
        colorIndex: 0,
        points: points(...values.map((v, i) => [i, v] as const)),
        latest: new BigNumber(values[values.length - 1] ?? "0"),
      },
    ];
  }

  it("复现官方确证样本（binary）：max 35% → 轴 40%，刻度 0/10/20/30/40", () => {
    const axisMax = probabilityAxisMax(seriesOf("0.35"));
    expect(axisMax.toString()).toBe("0.4");
    const ticks = probabilityAxisTicks(axisMax).map((t) => t.times(100).toString());
    expect(ticks).toEqual(["0", "10", "20", "30", "40"]);
  });

  it("binary 上界不越 100%：max 96.2% → 间隔 25pp → 轴 100%", () => {
    expect(probabilityAxisMax(seriesOf("0.962")).toString()).toBe("1");
  });

  it("刻度恒为整数百分比——max 23.5% → 间隔 10pp → 轴 40%，不出 7.5% 这种碎刻度", () => {
    const axisMax = probabilityAxisMax(seriesOf("0.235"));
    const ticks = probabilityAxisTicks(axisMax).map((t) => t.times(100).toString());
    expect(ticks).toEqual(["0", "10", "20", "30", "40"]);
  });

  it("极小值也给整数刻度（间隔有 1pp 下限）：max 0.1% → 轴 4%", () => {
    const axisMax = probabilityAxisMax(seriesOf("0.001"));
    const ticks = probabilityAxisTicks(axisMax).map((t) => t.times(100).toString());
    expect(ticks).toEqual(["0", "1", "2", "3", "4"]);
  });

  it("全 0 / 无数据 → 兜底 0.1（不塌成 0 宽域）", () => {
    expect(probabilityAxisMax(seriesOf("0")).toString()).toBe("0.1");
    expect(probabilityAxisMax([]).toString()).toBe("0.1");
  });

  /**
   * 🔴 A-16.1 的 decisive 样本：`fed-decision-in-september` 最高线 78%，官方轴仍到 100%。
   * 多线**不看极值** ⇒ 这条同时也是「别再把 binary 的自适应规则推广到 multi」的回归闸。
   */
  it("多线恒钉 [0,1]：max 仅 78% 也给轴 100%（非自适应的 80%）", () => {
    const series = [...seriesOf("0.1"), ...seriesOf("0.78")];
    expect(probabilityAxisMax(series).toString()).toBe("1");
    const ticks = probabilityAxisTicks(probabilityAxisMax(series)).map((t) =>
      t.times(100).toString(),
    );
    expect(ticks).toEqual(["0", "25", "50", "75", "100"]);
  });
});

describe("probabilityAxisTicks", () => {
  it("0→上界等分 5 档", () => {
    const ticks = probabilityAxisTicks(new BigNumber("0.6")).map((t) => t.toString());
    expect(ticks).toEqual(["0", "0.15", "0.3", "0.45", "0.6"]);
  });

  it("上界 1 → 0/25/50/75/100%（多线恒走这一档）", () => {
    const ticks = probabilityAxisTicks(new BigNumber(1)).map((t) => t.toString());
    expect(ticks).toEqual(["0", "0.25", "0.5", "0.75", "1"]);
  });
});

describe("probabilityTimeExtent", () => {
  it("取各腿并集（实测 batch 各腿时间戳不严格对齐）", () => {
    const series = [
      {
        tokenId: "a",
        label: "A",
        colorIndex: 0,
        points: points([5, "0.1"], [9, "0.2"]),
        latest: new BigNumber("0.2"),
      },
      {
        tokenId: "b",
        label: "B",
        colorIndex: 1,
        points: points([4, "0.1"], [8, "0.2"]),
        latest: new BigNumber("0.2"),
      },
    ];
    expect(probabilityTimeExtent(series)).toEqual([4, 9]);
  });

  it("无点 → null（页面渲空态）", () => {
    expect(probabilityTimeExtent([])).toBeNull();
  });
});

describe("nearestPricePoint", () => {
  const series = points([100, "0.1"], [200, "0.2"], [300, "0.3"]);

  it("取时间最近的点", () => {
    expect(nearestPricePoint(series, 190)?.probability.toString()).toBe("0.2");
    expect(nearestPricePoint(series, 260)?.probability.toString()).toBe("0.3");
  });

  it("超出范围 → 钳到端点", () => {
    expect(nearestPricePoint(series, 0)?.t).toBe(100);
    expect(nearestPricePoint(series, 9999)?.t).toBe(300);
  });

  it("空序列 → null", () => {
    expect(nearestPricePoint([], 100)).toBeNull();
  });
});
