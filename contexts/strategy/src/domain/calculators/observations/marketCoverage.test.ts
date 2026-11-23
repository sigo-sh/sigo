import { describe, expect, it } from "vitest";

import { marketCoverageLines } from "./marketCoverage";

describe("marketCoverageLines", () => {
  it("起点晚于回测起点或尚无归档的标 partial，按币与数据源排序", () => {
    const from = Date.UTC(2026, 0, 1);
    const lines = marketCoverageLines(
      [
        { coin: "ETH", source: "predictedFunding", startedAt: null },
        { coin: "BTC", source: "predictedFunding", startedAt: Date.UTC(2026, 10, 16) },
        { coin: "BTC", source: "assetCtx", startedAt: Date.UTC(2025, 6, 1) },
      ],
      from,
    );
    expect(lines.map(({ coin, source, partial }) => [coin, source, partial])).toEqual([
      ["BTC", "assetCtx", false],
      ["BTC", "predictedFunding", true],
      ["ETH", "predictedFunding", true],
    ]);
  });
});
