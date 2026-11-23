import { describe, expect, it } from "vitest";

import { classifyBorrowLendReject } from "./borrowLendCommandError";

describe("classifyBorrowLendReject", () => {
  it.each([
    ["Borrow/Lend error: Too many operations", "tooManyOperations"],
    ["Borrow/Lend error: Insufficient collateral for operation", "insufficientCollateral"],
    ["Invalid number of decimals", "invalidDecimals"],
    ["Insufficient balance or limits exceeded", "insufficientBalance"],
    ["Borrow/Lend error: Minimum amount supplied is $1", "belowMinimumPosition"],
    ["Borrow/Lend error: Exceeded cap for asset", "other"],
    ["fetch failed", "other"],
  ] as const)("%s ⇒ %s", (message, reason) => {
    expect(classifyBorrowLendReject(message)).toBe(reason);
  });
});
