import { describe, expect, it } from "vitest";

import { classifyTradeLocator, parseSpotLocator } from "./tradeLocatorSyntax";

describe("classifyTradeLocator —— 交易定位串语法分类（ADR-0180）", () => {
  it.each([
    ["perp", "BTC", "perp"],
    ["大小写敏感 perp", "kPEPE", "perp"],
    ["小写 perp（规范化归 perps）", "btc", "perp"],
    ["HIP-3", "xyz:XYZ100", "perp"],
    ["计价后缀", "BTC-USD", "perp"],
    ["小写计价后缀", "eth-usdc", "perp"],
    ["HIP-3 计价后缀", "xyz:GOLD-USD", "perp"],
    ["spot asset", "@1054", "spot"],
    ["spot 显示名 pair", "USDT/USDC", "spot"],
    ["spot 带连字符 token", "PUMP-26/USDC", "spot"],
    ["非法 spot 形：三段", "ETH/foo/bar", "perp"],
    ["非法 spot 形：@ 非数字", "@abc", "perp"],
    ["outcome slug", "btc-above-84888-yes-oct-05-0600", "outcome"],
    [
      "outcome slug 带 venue",
      "txyz:tennessee-titans-v-baltimore-ravens-total-465-under",
      "outcome",
    ],
    ["outcome slug 大小写 / 标点变体", "TXYZ:Tennessee-Titans-+11.5-Yes", "outcome"],
    ["raw outcome coin #", "#103950", "outcome"],
    ["raw outcome balance coin +", "+103950", "outcome"],
    ["空串", "", "perp"],
    ["全空白", "   ", "perp"],
  ] as const)("%s：%j → %s", (_case, raw, kind) => {
    expect(classifyTradeLocator(raw).kind).toBe(kind);
  });

  it("locator 去首尾空白，其余原样（规范化归 context）", () => {
    expect(classifyTradeLocator("  kPEPE ")).toEqual({ kind: "perp", locator: "kPEPE" });
    expect(classifyTradeLocator(" USDT/USDC")).toEqual({ kind: "spot", locator: "USDT/USDC" });
  });
});

describe("parseSpotLocator —— spot 定位串语法", () => {
  it.each(["USDT/USDC", "@1269", "PUMP-26/USDC", "2Z/USDC"])("%j 是", (raw) => {
    expect(parseSpotLocator(raw)).not.toBeNull();
  });

  it.each(["ETH", "ETH/foo/bar", "@", "@1a", "/USDC", "../bad", "xyz:SPCX", ""])(
    "%j 不是",
    (raw) => {
      expect(parseSpotLocator(raw)).toBeNull();
    },
  );
});
