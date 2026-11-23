import { describe, expect, it } from "vitest";

import { resolveMarketHeal } from "./resolveMarketHeal";

const UNIVERSE = ["ETH", "BTC", "SOL", "kPEPE"].map((coin) => ({ coin }));

describe("resolveMarketHeal", () => {
  it("非空但不在 universe 的 coin → 回落到 default", () => {
    expect(resolveMarketHeal("GARBAGE", UNIVERSE, true, "ETH")).toBe("ETH");
  });

  it("可解析但非规范 → 改写成 universe 原样 coin", () => {
    expect(resolveMarketHeal("kpepe", UNIVERSE, true, "ETH")).toBe("kPEPE");
    expect(resolveMarketHeal("BTC-USD", UNIVERSE, true, "ETH")).toBe("BTC");
  });

  it("universe 未就绪 → null（等加载，先不裁决，哪怕 coin 当前不在空列表里）", () => {
    expect(resolveMarketHeal("ETH", [], false, "ETH")).toBeNull();
  });

  it("coin 已规范（在 universe 内）→ null（无需自愈）", () => {
    expect(resolveMarketHeal("SOL", UNIVERSE, true, "ETH")).toBeNull();
  });

  it("coin 为 null → null（种子交给 adapter，本函数不接管）", () => {
    expect(resolveMarketHeal(null, UNIVERSE, true, "ETH")).toBeNull();
  });
});
