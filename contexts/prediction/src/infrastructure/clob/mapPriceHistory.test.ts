import { describe, expect, it } from "vitest";

import { mapPriceHistory } from "./mapPriceHistory";

describe("mapPriceHistory — CLOB /prices-history DTO → PricePoint[]", () => {
  it("history 点 → {t(unix秒), probability(BigNumber 0..1)}", () => {
    const points = mapPriceHistory({
      history: [
        { t: 1784095210, p: 0.5815 },
        { t: 1784095806, p: 0.62 },
      ],
    });
    expect(points).toHaveLength(2);
    expect(points[0]!.t).toBe(1784095210);
    expect(points[0]!.probability.toString()).toBe("0.5815");
    expect(points[1]!.probability.toString()).toBe("0.62");
  });

  it("缺 history / 非数组 → 空数组（不崩）", () => {
    expect(mapPriceHistory({})).toEqual([]);
    expect(mapPriceHistory({ history: null })).toEqual([]);
  });

  it("malformed 点（缺 t）跳过；缺 p → safeBN 兜底 0", () => {
    const points = mapPriceHistory({
      history: [
        { p: 0.5 }, // 缺 t → 跳过
        { t: 100 }, // 缺 p → 0
        { t: 200, p: 0.3 },
      ],
    });
    expect(points.map((pt) => pt.t)).toEqual([100, 200]);
    expect(points[0]!.probability.toString()).toBe("0");
    expect(points[1]!.probability.toString()).toBe("0.3");
  });
});
