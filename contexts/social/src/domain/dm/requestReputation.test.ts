// 请求卡账户价值档位（SIGLA-2138）：金额只给档位，读不到不臆造。
import { describe, expect, it } from "vitest";

import { ACCOUNT_VALUE_TIERS, accountValueTierOf } from "./requestReputation";

describe("accountValueTierOf", () => {
  it("按档位下界落档（含边界）", () => {
    expect(accountValueTierOf("0")).toBe("under_1k");
    expect(accountValueTierOf("999.99")).toBe("under_1k");
    expect(accountValueTierOf("1000")).toBe("1k_10k");
    expect(accountValueTierOf("9999")).toBe("1k_10k");
    expect(accountValueTierOf("10000")).toBe("10k_100k");
    expect(accountValueTierOf("100000")).toBe("100k_1m");
    expect(accountValueTierOf("1000000")).toBe("over_1m");
    expect(accountValueTierOf("123456789.5")).toBe("over_1m");
  });

  it("负值 / 非有限值 → null（不印档位冒充有钱）", () => {
    expect(accountValueTierOf("-1")).toBeNull();
    expect(accountValueTierOf("abc")).toBeNull();
  });

  it("档位清单就是这五档", () => {
    expect(ACCOUNT_VALUE_TIERS).toHaveLength(5);
  });
});
