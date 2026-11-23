import { describe, expect, it } from "vitest";

import { formatBalanceAmounts } from "./credentialBalance";

describe("formatBalanceAmounts", () => {
  it("美元和人民币用符号，金额原样保留两位", () => {
    expect(formatBalanceAmounts([{ currency: "USD", amount: "4.21" }])).toBe("$4.21");
    expect(formatBalanceAmounts([{ currency: "CNY", amount: "36.80" }])).toBe("¥36.80");
  });

  it("多于两位小数向下截到两位，不把余额显示得比实际多（OpenRouter 剩余上限带 9 位小数，SIGLA-1670）", () => {
    expect(formatBalanceAmounts([{ currency: "USD", amount: "42.452183149" }])).toBe("$42.45");
    expect(formatBalanceAmounts([{ currency: "USD", amount: "0.009" }])).toBe("$0.00");
  });

  it("读不懂的金额原样显示", () => {
    expect(formatBalanceAmounts([{ currency: "USD", amount: "n/a" }])).toBe("$n/a");
  });

  it("其他币种写币种代码，多币种用分隔点连接", () => {
    expect(
      formatBalanceAmounts([
        { currency: "USD", amount: "1" },
        { currency: "EUR", amount: "2.5" },
      ]),
    ).toBe("$1.00 · 2.50 EUR");
  });
});
