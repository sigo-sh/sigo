import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { orderSubmitSubtitle } from "./orderSubmitSubtitle";

/** 数量格式化替身：真身是各自 market entity 的 `formatSizeForDisplay`，本函数不关心它怎么补位。 */
const formatSize = (size: string) => `${size}`;

function subtitle(patch: Partial<Parameters<typeof orderSubmitSubtitle>[0]> = {}) {
  return orderSubmitSubtitle({
    orderBasis: "value",
    size: "52.436",
    orderValue: new BigNumber("2000"),
    formatSize,
    base: "HYPE",
    quote: "USDC",
    ...patch,
  });
}

describe("orderSubmitSubtitle（SIGLA-774）", () => {
  // 稿的规则原文：按钮副标恒印 Qty 字段**没在用**的那个计价。它存在的理由是 mobile 的单位
  // 下拉有三态（base / quote / margin），填错单位在按下去之前只有这一处看得出来。
  it("Qty 以 quote 计价时，副标印 base 数量", () => {
    expect(subtitle({ orderBasis: "value" })).toBe("≈ 52.436 HYPE");
  });

  it("Qty 以保证金计价时同样印 base 数量（保证金也不是 base）", () => {
    expect(subtitle({ orderBasis: "margin" })).toBe("≈ 52.436 HYPE");
  });

  it("Qty 以 base 计价时，副标翻面印 quote 名义额", () => {
    expect(subtitle({ orderBasis: "size" })).toBe("≈ 2,000.00 USDC");
  });

  // SIGLA-805：% 态下 Qty 框印的既不是 base 也不是 quote，base 数量只剩副标这一个落点。
  it("Qty 印着百分比时，size 档也印 base 数量", () => {
    expect(subtitle({ orderBasis: "size", showsSizeRatio: true })).toBe("≈ 52.436 HYPE");
  });

  it("百分比态不改变「数量为空就不印」的口径", () => {
    expect(subtitle({ orderBasis: "size", showsSizeRatio: true, size: "" })).toBeNull();
  });

  // 名义额是 px×sz 派生的只读预估、从不进 wire ⇒ 镜像门 HALF_UP，与官方逐位一致（SIGLA-1093）。
  it.each([
    ["2000.015", "≈ 2,000.02 USDC"], // 末位恰为 5 进位
    ["2000.014", "≈ 2,000.01 USDC"],
  ])("quote 名义额 %s 四舍五入到 2dp", (orderValue, expected) => {
    expect(subtitle({ orderBasis: "size", orderValue: new BigNumber(orderValue) })).toBe(expected);
  });

  it.each(["", "0"])("数量为 %s 时不印副标（空态下 ≈ 0 是噪音）", (size) => {
    expect(subtitle({ size })).toBeNull();
  });

  it("名义额缺席时不印副标，不拿 0 顶替", () => {
    expect(subtitle({ orderBasis: "size", orderValue: null })).toBeNull();
  });

  it("数量不是数时不印副标（用户正在输入的中间态）", () => {
    expect(subtitle({ size: "abc" })).toBeNull();
  });
});
