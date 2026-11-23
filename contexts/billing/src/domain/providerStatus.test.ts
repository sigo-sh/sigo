import { describe, expect, it } from "vitest";

import { mapAppleNotification, mapStripeStatus } from "./providerStatus";

describe("mapStripeStatus：Stripe subscription 状态投影到付费订阅状态", () => {
  it.each([
    ["active", "active"],
    ["past_due", "past_due"],
    ["unpaid", "past_due"],
    ["canceled", "expired"],
    ["incomplete_expired", "expired"],
    ["paused", "expired"],
  ] as const)("%s → %s，未设 cancel_at_period_end 时自动续费", (stripe, status) => {
    expect(mapStripeStatus(stripe, false)).toEqual({ status, autoRenew: true });
  });

  it("cancel_at_period_end 只关自动续费，期内照常 active", () => {
    expect(mapStripeStatus("active", true)).toEqual({ status: "active", autoRenew: false });
  });

  it("未付款的 incomplete、不提供的 trialing、未知状态都不建订阅", () => {
    expect(mapStripeStatus("incomplete", false)).toBeNull();
    expect(mapStripeStatus("trialing", false)).toBeNull();
    expect(mapStripeStatus("something_new", false)).toBeNull();
  });
});

describe("mapAppleNotification：App Store Server Notifications V2 → 付费订阅动作", () => {
  it("首购 / 续订 / 兑换优惠都 upsert 为 active 并入账，入账种类区分首购、续订、升级", () => {
    expect(mapAppleNotification("SUBSCRIBED", "INITIAL_BUY")).toEqual({
      kind: "upsert",
      status: "active",
      ledger: "purchase",
    });
    expect(mapAppleNotification("SUBSCRIBED", "RESUBSCRIBE")).toEqual({
      kind: "upsert",
      status: "active",
      ledger: "purchase",
    });
    expect(mapAppleNotification("DID_RENEW", "BILLING_RECOVERY")).toEqual({
      kind: "upsert",
      status: "active",
      ledger: "renewal",
    });
    expect(mapAppleNotification("OFFER_REDEEMED", "UPGRADE")).toEqual({
      kind: "upsert",
      status: "active",
      ledger: "upgrade",
    });
    expect(mapAppleNotification("OFFER_REDEEMED", undefined)).toEqual({
      kind: "upsert",
      status: "active",
      ledger: "purchase",
    });
  });

  it("续订开关只改 auto_renew", () => {
    expect(mapAppleNotification("DID_CHANGE_RENEWAL_STATUS", "AUTO_RENEW_DISABLED")).toEqual({
      kind: "setAutoRenew",
      autoRenew: false,
    });
    expect(mapAppleNotification("DID_CHANGE_RENEWAL_STATUS", "AUTO_RENEW_ENABLED")).toEqual({
      kind: "setAutoRenew",
      autoRenew: true,
    });
  });

  it("扣款失败带宽限进 grace，不带宽限进 past_due；到期与宽限到期都 expired", () => {
    expect(mapAppleNotification("DID_FAIL_TO_RENEW", "GRACE_PERIOD")).toEqual({
      kind: "setStatus",
      status: "grace",
    });
    expect(mapAppleNotification("DID_FAIL_TO_RENEW", undefined)).toEqual({
      kind: "setStatus",
      status: "past_due",
    });
    expect(mapAppleNotification("EXPIRED", "VOLUNTARY")).toEqual({
      kind: "setStatus",
      status: "expired",
    });
    expect(mapAppleNotification("GRACE_PERIOD_EXPIRED", undefined)).toEqual({
      kind: "setStatus",
      status: "expired",
    });
  });

  it("退款与家庭共享撤销立即 revoked 并记负向账", () => {
    expect(mapAppleNotification("REFUND", undefined)).toEqual({ kind: "revoke", ledger: "refund" });
    expect(mapAppleNotification("REVOKE", undefined)).toEqual({ kind: "revoke", ledger: "refund" });
  });

  it("续订偏好变更改档位 / 价格；其余通知只记 inbox 不动订阅", () => {
    expect(mapAppleNotification("DID_CHANGE_RENEWAL_PREF", "DOWNGRADE")).toEqual({
      kind: "changePlan",
    });
    expect(mapAppleNotification("CONSUMPTION_REQUEST", undefined)).toEqual({ kind: "ignore" });
    expect(mapAppleNotification("TEST", undefined)).toEqual({ kind: "ignore" });
  });
});
