import { describe, expect, it } from "vitest";

import { PERPS_BASIC_ORDER_TYPES, PERPS_PRO_ORDER_TYPES } from "./orderTypeLabels";

describe("perps 订单类型清单（SIGLA-814）", () => {
  it("Trailing Stop 只进 Pro 档，基础档仍是市价 / 限价", () => {
    expect(PERPS_PRO_ORDER_TYPES).toContain("trailingStop");
    expect(PERPS_BASIC_ORDER_TYPES).not.toContain("trailingStop");
    expect(PERPS_BASIC_ORDER_TYPES).toEqual(["market", "limit"]);
  });
});
