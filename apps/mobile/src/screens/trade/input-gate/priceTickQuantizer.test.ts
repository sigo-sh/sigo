// 键入期价格闸的两档用例（SIGLA-807 / ADR-0140 决策 1）：
//   · JS 档 `market.acceptsPriceInput` —— 非法键入串不进 draft（判据归内核单点）。
//   · native 档 `priceInputMaxLength` —— 已到位数上限时把长度钉死，按键在 native 层就被吞，
//     不走「渲染 → 回退」那一跳（设备实测该跳可见 ~167ms）。
import { describe, expect, it } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { priceInputMaxLength } from "./priceTickQuantizer";

// ETH szDecimals=4 ⇒ 小数位上限 6-4 = 2；在 `2692.x` 这个量级上真正咬住的是 5 sig figs。
const eth = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

describe("market.acceptsPriceInput（JS 档，判据归内核）", () => {
  it("放行中间态与合法 tick，挡住超精度", () => {
    expect(eth.acceptsPriceInput("")).toBe(true);
    expect(eth.acceptsPriceInput(".")).toBe(true);
    expect(eth.acceptsPriceInput("2692.6")).toBe(true);
    expect(eth.acceptsPriceInput("2692.65")).toBe(false);
  });
});

describe("priceInputMaxLength", () => {
  it("末尾还能再加一位合法数字时不设限", () => {
    // `2692` 追加一位 ⇒ `26920`（5 sig figs）仍合法。
    expect(priceInputMaxLength("2692", eth)).toBeUndefined();
    // `269.6` 追加一位 ⇒ `269.65`（5 sig figs / 2 位小数）仍合法。
    expect(priceInputMaxLength("269.6", eth)).toBeUndefined();
  });

  it("已到位数上限时把长度钉死在当前值——GIF 复现的那一格", () => {
    // 屏上是 `2692.6`，再敲任何一位都是 6 sig figs ⇒ native 直接不收。
    // 追加 `0` 得 `2692.60` 虽仍合法，但数值没变，不算「还能长」。
    expect(priceInputMaxLength("2692.6", eth)).toBe("2692.6".length);
    // 小数位上限（6 - szDecimals = 2）先于 sig figs 咬住的那一档。
    expect(priceInputMaxLength("26.92", eth)).toBe("26.92".length);
  });

  it("整数价不设限——HL 对整数不套 5 sig figs", () => {
    // https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size
    // 「integer prices are always allowed, regardless of the number of significant figures」
    expect(eth.isValidPriceTick("269250")).toBe(true);
    expect(priceInputMaxLength("26925", eth)).toBeUndefined();
  });

  it("尾随零到小数位上限即钉死——SOL 逐键 `0.0000001` 停在 `0.0000`（SIGLA-1119）", () => {
    // SOL szDecimals=2 ⇒ 6-2 = 4 位小数；尾随零按键入串计入。
    const sol = new PerpMarket({
      coin: "SOL",
      assetIndex: 5,
      szDecimals: 2,
      maxLeverage: 20,
      onlyIsolated: false,
      isDelisted: false,
    });
    expect(priceInputMaxLength("0.000", sol)).toBeUndefined();
    expect(priceInputMaxLength("0.0000", sol)).toBe("0.0000".length);
    expect(sol.acceptsPriceInput("0.00000")).toBe(false);
  });

  it("空值与单独小数点不设限，否则框会被长度 0 锁死", () => {
    expect(priceInputMaxLength("", eth)).toBeUndefined();
    expect(priceInputMaxLength(".", eth)).toBeUndefined();
  });
});
