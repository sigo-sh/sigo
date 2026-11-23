import { describe, expect, it } from "vitest";

import { calculateMaxDrawdownPct, safeBN } from "../index";

describe("calculateMaxDrawdownPct", () => {
  it("按每个 PnL 起点的账户价值计算最大回撤", () => {
    const accountValueHistory = [
      { timestamp: 1, value: "671.6" },
      { timestamp: 2, value: "605.91" },
    ];
    const pnlHistory = [
      { timestamp: 1, value: "27.24" },
      { timestamp: 2, value: "-31.06" },
    ];

    const pnlDrawdown = safeBN(pnlHistory[0]?.value).minus(safeBN(pnlHistory[1]?.value));
    const accountValueDrawdownPct = safeBN(accountValueHistory[0]?.value)
      .minus(safeBN(accountValueHistory[1]?.value))
      .dividedBy(safeBN(accountValueHistory[0]?.value))
      .multipliedBy(100);
    const result = calculateMaxDrawdownPct(accountValueHistory, pnlHistory);

    expect(pnlDrawdown.toFixed(2)).toBe("58.30");
    expect(accountValueDrawdownPct.toFixed(2)).toBe("9.78");
    expect(safeBN(result).toFixed(2)).toBe("8.68");
    expect(safeBN(result).toFixed(2)).not.toBe("9.78");
  });

  it("只从 PnL 新高起算，低于历史峰值的局部高点不作起点（官方 running-peak，非 doc 字面穷举）", () => {
    const accountValueHistory = [
      { timestamp: 1, value: "1000" },
      { timestamp: 2, value: "100" },
      { timestamp: 3, value: "80" },
    ];
    const pnlHistory = [
      { timestamp: 1, value: "100" },
      { timestamp: 2, value: "90" },
      { timestamp: 3, value: "80" },
    ];

    // doc 字面穷举会取 (90 - 80) / 100 = 10%
    expect(calculateMaxDrawdownPct(accountValueHistory, pnlHistory)).toBe("2");
  });

  it("PnL 持平峰值时刷新分母为最新账户价值", () => {
    const accountValueHistory = [
      { timestamp: 1, value: "20" },
      { timestamp: 2, value: "50" },
      { timestamp: 3, value: "40" },
    ];
    const pnlHistory = [
      { timestamp: 1, value: "0" },
      { timestamp: 2, value: "0" },
      { timestamp: 3, value: "-10" },
    ];

    expect(calculateMaxDrawdownPct(accountValueHistory, pnlHistory)).toBe("20");
  });

  it("峰值初值为 0：PnL 从未回到 0 以上时回撤为 0", () => {
    const accountValueHistory = [
      { timestamp: 1, value: "100" },
      { timestamp: 2, value: "90" },
    ];
    const pnlHistory = [
      { timestamp: 1, value: "-5" },
      { timestamp: 2, value: "-15" },
    ];

    expect(calculateMaxDrawdownPct(accountValueHistory, pnlHistory)).toBe("0");
  });

  it("忽略零分母和非数值样本", () => {
    const accountValueHistory = [
      { timestamp: 1, value: "0" },
      { timestamp: 2, value: "bad" },
      { timestamp: 4, value: "100" },
    ];
    const pnlHistory = [
      { timestamp: 1, value: "10" },
      { timestamp: 2, value: "5" },
      { timestamp: 3, value: "bad" },
      { timestamp: 5, value: "-10" },
    ];

    expect(calculateMaxDrawdownPct(accountValueHistory, pnlHistory)).toBe("0");
    expect(calculateMaxDrawdownPct([], [])).toBe("0");
  });

  it("入场时间跳过早期PnL，但分母仍按原PnL索引而非account timestamp", () => {
    const account = [
      { timestamp: 99, value: "10" },
      { timestamp: 1, value: "100" },
      { timestamp: 3, value: "80" },
    ];
    const pnl = [
      { timestamp: 1, value: "100" },
      { timestamp: 2, value: "10" },
      { timestamp: 3, value: "0" },
    ];
    expect(calculateMaxDrawdownPct(account, pnl, 2)).toBe("10");
    expect(calculateMaxDrawdownPct(account, pnl, undefined)).toBe("1000");
    expect(calculateMaxDrawdownPct(account, pnl, 4)).toBe("0");
  });

  it("兼容没有入场值、零入场值及既有负分母异常形状", () => {
    const account = [
      { timestamp: 1, value: "-100" },
      { timestamp: 2, value: "-90" },
    ];
    const pnl = [
      { timestamp: 1, value: "10" },
      { timestamp: 2, value: "20" },
    ];
    expect(calculateMaxDrawdownPct(account, pnl)).toBe("10");
    expect(calculateMaxDrawdownPct(account, pnl, undefined)).toBe("10");
    expect(calculateMaxDrawdownPct(account, pnl, 0)).toBe("10");
  });
});
