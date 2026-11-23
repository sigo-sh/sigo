import { beforeEach, describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { orderDraftTestDriver, seedOrderDraft } from "../../../testing";
import { createPerpsOrderTicketTransitionContext } from "./perpsOrderTicketReducer";

// SIGLA-1127：Total Orders / Size Skew 输入期接纳门（逐键输入的回显口径）。
const sol = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

const context = createPerpsOrderTicketTransitionContext({
  market: sol,
  leverage: 20,
  marginMode: "cross",
  canUseTradingMode: true,
  mid: "150",
  mark: "150",
});

function typeKeys(keys: string, patchOf: (value: string) => Record<string, string>): string {
  return [...keys].reduce((value, key) => {
    const next = `${value}${key}`;
    const outcome = orderDraftTestDriver.dispatch(
      { type: "editScaleLadder", patch: patchOf(next) },
      context,
    );
    return outcome.status === "accepted" ? next : value;
  }, "");
}

describe("editScaleLadder 的 Total Orders / Size Skew 接纳门（SIGLA-1127）", () => {
  beforeEach(() => seedOrderDraft());

  it("Total Orders 逐键 1000 停在 100；0 拒收并带 invalidScaleOrderCount", () => {
    expect(typeKeys("1000", (v) => ({ scaleTotalOrders: v }))).toBe("100");
    seedOrderDraft();
    expect(
      orderDraftTestDriver.dispatch(
        { type: "editScaleLadder", patch: { scaleTotalOrders: "0" } },
        context,
      ),
    ).toEqual({
      status: "rejected",
      rejection: { code: "invalidScaleOrderCount", field: "scaleTotalOrders" },
    });
  });

  it("Size Skew 逐键 1.234 停在 1.23；1000 停在 100", () => {
    expect(typeKeys("1.234", (v) => ({ scaleSizeSkew: v }))).toBe("1.23");
    seedOrderDraft();
    expect(typeKeys("1000", (v) => ({ scaleSizeSkew: v }))).toBe("100");
    seedOrderDraft();
    expect(
      orderDraftTestDriver.dispatch(
        { type: "editScaleLadder", patch: { scaleSizeSkew: "101" } },
        context,
      ),
    ).toEqual({
      status: "rejected",
      rejection: { code: "invalidScaleSizeSkew", field: "scaleSizeSkew" },
    });
  });
});
