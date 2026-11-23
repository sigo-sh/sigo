import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { FundingComparisonRow } from "../../domain/entities/FundingComparisonRow";
import {
  DEFAULT_FUNDING_COMPARISON_ORDERING,
  nextFundingComparisonOrdering,
  projectFundingComparisonOrdering,
} from "./projectFundingComparisonOrdering";

function row(coin: string, oiUsd: number, hlHourlyRate?: number): FundingComparisonRow {
  return new FundingComparisonRow({
    coin,
    isTradable: true,
    oiUsd: new BigNumber(oiUsd),
    hlHourlyRate: hlHourlyRate === undefined ? undefined : new BigNumber(hlHourlyRate),
  });
}

describe("projectFundingComparisonOrdering", () => {
  const rows = [row("AAA", 100), row("BBB", 300), row("CCC", 200)];

  it("缺省 OI 降序", () => {
    const ordered = projectFundingComparisonOrdering(
      rows,
      DEFAULT_FUNDING_COMPARISON_ORDERING,
      "8hour",
      new Set(),
    );
    expect(ordered.map((r) => r.coin)).toEqual(["BBB", "CCC", "AAA"]);
  });

  it("收藏币恒置顶，不受排序列/方向影响", () => {
    const ordered = projectFundingComparisonOrdering(
      rows,
      DEFAULT_FUNDING_COMPARISON_ORDERING,
      "8hour",
      new Set(["AAA"]),
    );
    expect(ordered[0]?.coin).toBe("AAA");
  });

  it("按 HL 费率列排序，缺数据的行恒排在非收藏行末尾（升序/降序皆然）", () => {
    const withMissing = [row("X", 10, 0.01), row("Y", 20), row("Z", 30, -0.005)];
    const desc = projectFundingComparisonOrdering(
      withMissing,
      { key: "hl", direction: "desc" },
      "8hour",
      new Set(),
    );
    expect(desc[desc.length - 1]?.coin).toBe("Y");
    const asc = projectFundingComparisonOrdering(
      withMissing,
      { key: "hl", direction: "asc" },
      "8hour",
      new Set(),
    );
    expect(asc[asc.length - 1]?.coin).toBe("Y");
  });

  it("nextFundingComparisonOrdering：换列从 desc 起（非 market 列），同列翻转方向", () => {
    expect(nextFundingComparisonOrdering(DEFAULT_FUNDING_COMPARISON_ORDERING, "hl")).toEqual({
      key: "hl",
      direction: "desc",
    });
    expect(nextFundingComparisonOrdering({ key: "hl", direction: "desc" }, "hl")).toEqual({
      key: "hl",
      direction: "asc",
    });
  });

  it("nextFundingComparisonOrdering：换到 market 列从 asc 起（币名默认升序更合理）", () => {
    expect(nextFundingComparisonOrdering(DEFAULT_FUNDING_COMPARISON_ORDERING, "market")).toEqual({
      key: "market",
      direction: "asc",
    });
  });
});
