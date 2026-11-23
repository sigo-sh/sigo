import { describe, expect, it } from "vitest";

import type { PortfolioBalanceActivityRow } from "./PortfolioActivityData";
import { createPortfolioBalanceRowCache } from "./portfolioBalanceRowCache";

function row(
  id: string,
  overrides: Partial<PortfolioBalanceActivityRow> = {},
): PortfolioBalanceActivityRow {
  return {
    id,
    coin: id,
    tokenIndex: 1,
    fullName: null,
    total: "1",
    available: "1",
    value: "$1.00",
    pnl: null,
    pnlTone: "neutral",
    contract: { kind: "token", tokenId: `0x${id}` },
    ...overrides,
  };
}

describe("createPortfolioBalanceRowCache", () => {
  it("内容没变：整表与每行都交回上一轮的引用", () => {
    const cache = createPortfolioBalanceRowCache();
    const first = cache.reconcile([row("HYPE"), row("PURR")]);

    const second = cache.reconcile([row("HYPE"), row("PURR")]);

    expect(second).toBe(first);
  });

  it("只有一行变：只换那一行，其余行沿用旧引用，整表换新", () => {
    const cache = createPortfolioBalanceRowCache();
    const first = cache.reconcile([row("HYPE"), row("PURR")]);

    const second = cache.reconcile([row("HYPE", { value: "$2.00" }), row("PURR")]);

    expect(second).not.toBe(first);
    expect(second[0]).not.toBe(first[0]);
    expect(second[0]?.value).toBe("$2.00");
    expect(second[1]).toBe(first[1]);
  });

  it("Contract 身份变了也算变（tokenId 不同）", () => {
    const cache = createPortfolioBalanceRowCache();
    const first = cache.reconcile([row("HYPE")]);

    const second = cache.reconcile([
      row("HYPE", { contract: { kind: "token", tokenId: "0xnew" } }),
    ]);

    expect(second[0]).not.toBe(first[0]);
  });

  it("重排：行引用沿用、整表换新且按新顺序", () => {
    const cache = createPortfolioBalanceRowCache();
    const first = cache.reconcile([row("HYPE"), row("PURR")]);

    const second = cache.reconcile([row("PURR"), row("HYPE")]);

    expect(second).not.toBe(first);
    expect(second).toEqual([first[1], first[0]]);
    expect(second[0]).toBe(first[1]);
  });

  it("成员减少：整表换新", () => {
    const cache = createPortfolioBalanceRowCache();
    const first = cache.reconcile([row("HYPE"), row("PURR")]);

    const second = cache.reconcile([row("HYPE")]);

    expect(second).not.toBe(first);
    expect(second).toEqual([first[0]]);
  });
});
