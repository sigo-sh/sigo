import { describe, expect, it } from "vitest";

import { backtestNetChange, totalFees } from "./strategyFigures";

// 回测与部署页上几处要现算的金额（SIGLA-1881 / SIGLA-1882 web）：回测净收益（期末权益 − 初始资金）、HL 费 + builder 费合计。

describe("strategyFigures", () => {
  it("回测净收益 = 期末权益 − 初始资金（含未平仓位，不是只算已平交易）", () => {
    expect(backtestNetChange({ initialCapital: "10000", finalEquity: "11842.3" })).toBe("1842.3");
    expect(backtestNetChange({ initialCapital: "10000", finalEquity: "9439.75" })).toBe("-560.25");
  });

  it("手续费合计 = HL 费 + builder 费", () => {
    expect(totalFees("4.17", "0.93")).toBe("5.1");
    expect(totalFees("0", "0")).toBe("0");
  });
});
