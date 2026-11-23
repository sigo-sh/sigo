import { describe, expect, it } from "vitest";

import { creditDestinationFor } from "./creditDestination";

describe("creditDestinationFor", () => {
  it("分离账户模式（manual / legacy 读态）：Arbitrum 路线 ⇒ Perps 余额", () => {
    expect(creditDestinationFor("disabled", "cctp")).toBe("perps");
    expect(creditDestinationFor("default", "legacy-bridge")).toBe("perps");
    expect(creditDestinationFor("dexAbstraction", "cctp")).toBe("perps");
  });

  it("分离账户模式：HyperEVM 路线落 Spot（deposit 的 destinationDex = spot，ADR-0158 决策 6）", () => {
    expect(creditDestinationFor("disabled", "hyperevm")).toBe("spot");
    expect(creditDestinationFor("default", "hyperevm")).toBe("spot");
  });

  it("统一余额模式按模式取余额类别，与 route 无关", () => {
    for (const route of ["cctp", "legacy-bridge", "hyperevm"] as const) {
      expect(creditDestinationFor("unifiedAccount", route)).toBe("unified");
      expect(creditDestinationFor("portfolioMargin", route)).toBe("portfolioMargin");
    }
  });

  it("模式未读到 ⇒ null，不猜", () => {
    expect(creditDestinationFor(undefined, "hyperevm")).toBeNull();
  });
});
