import { describe, expect, it } from "vitest";

import { validateMarketsSearch } from "./marketsSearch";

describe("validateMarketsSearch", () => {
  it("合法 tab / view 原样保留", () => {
    expect(validateMarketsSearch({ tab: "outcome", view: "funding" })).toEqual({
      tab: "outcome",
      view: "funding",
    });
  });

  it("非法值与未知键丢弃，回落默认", () => {
    expect(validateMarketsSearch({ tab: "nope", view: 3, utm: "x" })).toEqual({});
  });

  it("只给一项时另一项不出现", () => {
    expect(validateMarketsSearch({ view: "funding" })).toEqual({ view: "funding" });
  });
});
