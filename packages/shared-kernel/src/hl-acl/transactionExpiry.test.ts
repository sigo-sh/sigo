import { describe, expect, it } from "vitest";

import { createTransactionExpiry, TRANSACTION_EXPIRES_IN_MS } from "./transactionExpiry";

describe("createTransactionExpiry", () => {
  it("缺省开：签名时刻 + 15s", () => {
    let now = 1_000;
    const expiry = createTransactionExpiry(() => now);

    expect(expiry.isEnabled()).toBe(true);
    expect(expiry.expiresAfter()).toBe(1_000 + TRANSACTION_EXPIRES_IN_MS);
    now = 5_000;
    expect(expiry.expiresAfter()).toBe(20_000);
  });

  it("关闭后不产出 expiresAfter，重开恢复", () => {
    const expiry = createTransactionExpiry(() => 1_000);

    expiry.setEnabled(false);
    expect(expiry.isEnabled()).toBe(false);
    expect(expiry.expiresAfter()).toBeUndefined();
    expiry.setEnabled(true);
    expect(expiry.expiresAfter()).toBe(16_000);
  });
});
