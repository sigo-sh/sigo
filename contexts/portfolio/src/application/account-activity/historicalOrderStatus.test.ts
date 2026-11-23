import BigNumber from "bignumber.js";
import { describe, expect, test } from "vitest";

import { presentHistoricalOrderStatus } from "./historicalOrderStatus";

const ZERO = new BigNumber(0);
const present = (status: string, size = ZERO) => presentHistoricalOrderStatus(status, size);

describe("presentHistoricalOrderStatus（官方 hse 全分支）", () => {
  test.each([
    ["open", "Open"],
    ["triggered", "Triggered"],
    ["canceled", "Canceled"],
    ["rejected", "Rejected"],
    ["filled", "Filled"],
  ])("裸 %s → %s 无 tooltip", (raw, status) => {
    expect(present(raw)).toEqual({ status, reason: null });
  });

  test("filled 剩余 sz ≠ 0 → Partially Filled", () => {
    expect(present("filled", new BigNumber("0.5"))).toEqual({
      status: "Partially Filled",
      reason: null,
    });
  });

  test("marginCanceled 单独成 Margin Canceled", () => {
    expect(present("marginCanceled")).toEqual({
      status: "Margin Canceled",
      reason: "marginCanceled",
    });
  });

  test.each([
    "vaultWithdrawalCanceled",
    "openInterestCapCanceled",
    "selfTradeCanceled",
    "reduceOnlyCanceled",
    "siblingFilledCanceled",
    "delistedCanceled",
    "liquidatedCanceled",
    "outcomeSettledCanceled",
    "scheduledCancel",
    "internalCancel",
  ])("%s → Canceled + 原因", (raw) => {
    expect(present(raw)).toEqual({ status: "Canceled", reason: raw });
  });

  test.each([
    "tickRejected",
    "minTradeNtlRejected",
    "perpMarginRejected",
    "reduceOnlyRejected",
    "badAloPxRejected",
    "iocCancelRejected",
    "badTriggerPxRejected",
    "marketOrderNoLiquidityRejected",
    "positionIncreaseAtOpenInterestCapRejected",
    "positionFlipAtOpenInterestCapRejected",
    "tooAggressiveAtOpenInterestCapRejected",
    "openInterestIncreaseRejected",
    "insufficientSpotBalanceRejected",
    "oracleRejected",
    "perpMaxPositionRejected",
    "tooManyOpenOrdersRejected",
  ])("%s → Rejected + 原因", (raw) => {
    expect(present(raw)).toEqual({ status: "Rejected", reason: raw });
  });

  test("未知值按后缀兜底，原值进 reason", () => {
    expect(present("fooRejected")).toEqual({ status: "Rejected", reason: "fooRejected" });
    expect(present("barCanceled")).toEqual({ status: "Canceled", reason: "barCanceled" });
    expect(present("somethingNew")).toEqual({ status: "Open", reason: "somethingNew" });
  });
});
