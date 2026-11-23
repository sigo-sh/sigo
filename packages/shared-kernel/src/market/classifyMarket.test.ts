import { describe, expect, it } from "vitest";

import { classifyMarket } from "./classifyMarket";

describe("classifyMarket — HL coin 语法互斥分类", () => {
  it('裸字母数字 coin（无分隔符）→ "perp"', () => {
    expect(classifyMarket("BTC")).toBe("perp");
    expect(classifyMarket("ETH")).toBe("perp");
    expect(classifyMarket("1000PEPE")).toBe("perp");
    expect(classifyMarket("kPEPE")).toBe("perp");
  });

  it('HIP-3 builder perp（含 ":" 的 dex:coin）→ "perp"', () => {
    expect(classifyMarket("xyz:SPCX")).toBe("perp");
    expect(classifyMarket("test:ABC")).toBe("perp");
  });

  it('spot（"@{index}" 协议 ID 或 BASE/QUOTE 兼容形态）→ "spot"', () => {
    expect(classifyMarket("PURR/USDC")).toBe("spot");
    expect(classifyMarket("HYPE/USDC")).toBe("spot");
    expect(classifyMarket("@1035")).toBe("spot");
  });

  it('outcome（HIP-4，"#"/"+" 编码前缀）→ "outcome"', () => {
    expect(classifyMarket("#10")).toBe("outcome");
    expect(classifyMarket("#100000010")).toBe("outcome");
    expect(classifyMarket("+10")).toBe("outcome");
  });

  it("畸形输入：total，永不 throw，无分隔符垃圾默认 perp（合法性归 owning context 自愈）", () => {
    // 决策 A（ADR-0025 防御纵深）：分类器只看语法，永不抛；
    // 空串 / 全空白 / 垃圾 → 默认 perp，由 perps reconciler 校验自愈。
    expect(() => classifyMarket("")).not.toThrow();
    expect(classifyMarket("")).toBe("perp");
    expect(classifyMarket("   ")).toBe("perp");
    expect(classifyMarket("not-a-real-coin")).toBe("perp");
  });
});
