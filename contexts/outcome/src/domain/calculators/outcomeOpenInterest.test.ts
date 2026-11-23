import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { outcomeOpenInterest, type OutcomeOpenInterestSide } from "./outcomeOpenInterest";

const side = (circulatingSupply: string, markPx: string): OutcomeOpenInterestSide => ({
  circulatingSupply: new BigNumber(circulatingSupply),
  markPx: new BigNumber(markPx),
});

describe("outcomeOpenInterest", () => {
  it("逐侧 circulatingSupply × markPx 后合计（官方口径：Yes / No 两侧都算）", () => {
    // 实测样本 NFL Preseason W3: ATL v MIA —— 两侧标记价互补（0.66356 + 0.33644 = 1），
    // 官方 UI 显示 $431。
    const openInterest = outcomeOpenInterest([side("431", "0.66356"), side("431", "0.33644")]);

    expect(openInterest.toFixed(2)).toBe("431.00");
  });

  it("多腿市场把各腿两侧一并累加", () => {
    const openInterest = outcomeOpenInterest([
      side("100", "0.5"),
      side("100", "0.5"),
      side("40", "0.25"),
      side("40", "0.75"),
    ]);

    expect(openInterest.toFixed(2)).toBe("140.00");
  });

  it("空腿集合是 0，不是 NaN——没有可交易腿的市场在表里显示 0 而非崩掉", () => {
    expect(outcomeOpenInterest([]).toFixed(2)).toBe("0.00");
  });

  it("供应为 0 的腿贡献 0（已结算腿在 wire 上就是这个形态）", () => {
    const openInterest = outcomeOpenInterest([
      side("0", "1"),
      side("0", "0"),
      side("12", "0.5"),
      side("12", "0.5"),
    ]);

    expect(openInterest.toFixed(2)).toBe("12.00");
  });

  it("全程 BigNumber：浮点直乘会丢精度的样本仍精确", () => {
    // 0.1 * 3 在 IEEE754 下是 0.30000000000000004。
    const openInterest = outcomeOpenInterest([side("3", "0.1")]);

    expect(openInterest.toFixed(20)).toBe("0.30000000000000000000");
  });
});
