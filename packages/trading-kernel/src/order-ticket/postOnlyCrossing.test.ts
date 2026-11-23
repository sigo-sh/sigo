import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { postOnlyCrossedSide } from "./postOnlyCrossing";

const bbo = { bid: new BigNumber("4.5795"), ask: new BigNumber("4.6252") };

describe("postOnlyCrossedSide", () => {
  it("买价恰好等于 best ask ⇒ 穿 ask", () => {
    expect(postOnlyCrossedSide({ side: "buy", price: "4.6252", bbo })).toBe("ask");
  });

  it("买价高于 best ask ⇒ 穿 ask", () => {
    expect(postOnlyCrossedSide({ side: "buy", price: "5.1252", bbo })).toBe("ask");
  });

  it("买价低于 ask 一个 tick ⇒ 不拦", () => {
    expect(postOnlyCrossedSide({ side: "buy", price: "4.6251", bbo })).toBeNull();
  });

  it("卖价恰好等于 best bid ⇒ 穿 bid", () => {
    expect(postOnlyCrossedSide({ side: "sell", price: "4.5795", bbo })).toBe("bid");
  });

  it("卖价高于 bid 一个 tick ⇒ 不拦", () => {
    expect(postOnlyCrossedSide({ side: "sell", price: "4.5796", bbo })).toBeNull();
  });

  it("买单只看 ask：卖价侧再低也不算穿 bid", () => {
    expect(postOnlyCrossedSide({ side: "buy", price: "1", bbo })).toBeNull();
  });

  it("bbo 缺所需一侧 ⇒ 不拦", () => {
    expect(postOnlyCrossedSide({ side: "buy", price: "9", bbo: { bid: bbo.bid } })).toBeNull();
    expect(postOnlyCrossedSide({ side: "sell", price: "1", bbo: { ask: bbo.ask } })).toBeNull();
  });

  it("bbo 整体缺失 ⇒ 不拦", () => {
    expect(postOnlyCrossedSide({ side: "buy", price: "9", bbo: undefined })).toBeNull();
  });

  it("价格不是有限数 ⇒ 不拦（价格合法性归调用方）", () => {
    expect(postOnlyCrossedSide({ side: "buy", price: "abc", bbo })).toBeNull();
    expect(postOnlyCrossedSide({ side: "sell", price: "", bbo })).toBeNull();
  });
});
