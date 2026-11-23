import { describe, expect, it } from "vitest";

import type { BatchPricesHistoryDto } from "./clobDto";
import { mapBatchPriceHistory } from "./mapBatchPriceHistory";

describe("mapBatchPriceHistory", () => {
  it("map 每条腿的点，`p` 归一为 BigNumber", () => {
    const dto: BatchPricesHistoryDto = {
      history: {
        tokenA: [
          { t: 1, p: 0.5 },
          { t: 2, p: 0.62 },
        ],
        tokenB: [{ t: 1, p: 0.001 }],
      },
    };
    const result = mapBatchPriceHistory(dto);

    expect([...result.keys()]).toEqual(["tokenA", "tokenB"]);
    expect(result.get("tokenA")?.map((p) => p.probability.toString())).toEqual(["0.5", "0.62"]);
    expect(result.get("tokenB")?.[0]?.probability.toString()).toBe("0.001");
  });

  it("缺 `t` 的点丢弃、缺 `p` 兜底 0（复用单条版点级守卫）", () => {
    const dto: BatchPricesHistoryDto = {
      history: { tokenA: [{ p: 0.5 }, { t: 2 }, { t: 3, p: 0.7 }] },
    };
    const points = mapBatchPriceHistory(dto).get("tokenA");

    expect(points?.map((p) => [p.t, p.probability.toString()])).toEqual([
      [2, "0"],
      [3, "0.7"],
    ]);
  });

  it("某腿为 null → 该腿空数组（图渲空态，不崩）", () => {
    const dto: BatchPricesHistoryDto = { history: { tokenA: null } };
    expect(mapBatchPriceHistory(dto).get("tokenA")).toEqual([]);
  });

  it("history 缺失 → 空 map", () => {
    expect(mapBatchPriceHistory({}).size).toBe(0);
    expect(mapBatchPriceHistory({ history: null }).size).toBe(0);
  });
});
