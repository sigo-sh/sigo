import { describe, expect, it } from "vitest";

import {
  cryptoOrderExpiresAt,
  cryptoPeriodEnd,
  judgeCryptoPayment,
  planCryptoCredit,
  type CryptoOrderCandidate,
  type CryptoPriceTerms,
} from "./cryptoPrepay";

const CREATED = "2026-11-17T00:00:00.000Z";

function order(overrides: Partial<CryptoOrderCandidate> = {}): CryptoOrderCandidate {
  return {
    orderId: "o-pending",
    priceId: "p-pro-month",
    status: "pending",
    expectedAmount: "29",
    createdAt: CREATED,
    expiresAt: cryptoOrderExpiresAt(CREATED),
    ...overrides,
  };
}

const PRO_MONTH: CryptoPriceTerms = {
  priceId: "p-pro-month",
  planKey: "pro",
  interval: "month",
  intervalCount: 1,
  amount: "30",
};
const MAX_MONTH: CryptoPriceTerms = {
  priceId: "p-max-month",
  planKey: "max",
  interval: "month",
  intervalCount: 1,
  amount: "90",
};

describe("judgeCryptoPayment：按付款人命中订单，按实收比应付", () => {
  it("实收 = 应付与多付都入账（多付不退）", () => {
    const at = "2026-11-17T00:05:00.000Z";
    expect(judgeCryptoPayment([order()], { paidAt: at, amount: "29" })).toMatchObject({
      kind: "credit",
      late: false,
    });
    expect(judgeCryptoPayment([order()], { paidAt: at, amount: "29.000001" }).kind).toBe("credit");
  });

  it("差 0.000001 也算少付：underpaid 终态", () => {
    expect(
      judgeCryptoPayment([order()], { paidAt: "2026-11-17T00:05:00.000Z", amount: "28.999999" }),
    ).toMatchObject({ kind: "underpaid", order: { orderId: "o-pending" } });
  });

  it("有 pending 先认 pending；没有才认保留期内最近一张 expired（晚到款）", () => {
    const expiredOld = order({
      orderId: "o-exp-old",
      status: "expired",
      createdAt: "2026-11-10T00:00:00.000Z",
      expiresAt: "2026-11-10T00:30:00.000Z",
    });
    const expiredNew = order({
      orderId: "o-exp-new",
      status: "expired",
      createdAt: "2026-11-12T00:00:00.000Z",
      expiresAt: "2026-11-12T00:30:00.000Z",
    });
    const at = "2026-11-17T01:00:00.000Z";
    expect(
      judgeCryptoPayment([expiredOld, order(), expiredNew], { paidAt: at, amount: "29" }),
    ).toMatchObject({ kind: "credit", order: { orderId: "o-pending" } });
    expect(
      judgeCryptoPayment([expiredOld, expiredNew], { paidAt: at, amount: "29" }),
    ).toMatchObject({ kind: "credit", order: { orderId: "o-exp-new" }, late: true });
  });

  it("容忍期内（过期后 10 分钟）不算晚到，过了才算", () => {
    const pending = order();
    expect(
      judgeCryptoPayment([pending], { paidAt: "2026-11-17T00:40:00.000Z", amount: "29" }),
    ).toMatchObject({ late: false });
    expect(
      judgeCryptoPayment([pending], { paidAt: "2026-11-17T00:40:00.001Z", amount: "29" }),
    ).toMatchObject({ late: true });
  });

  it("无单 / 单比转账晚建 / expired 单超 90 天保留期 → unmatched", () => {
    expect(judgeCryptoPayment([], { paidAt: CREATED, amount: "29" }).kind).toBe("unmatched");
    expect(
      judgeCryptoPayment([order()], { paidAt: "2026-11-16T23:59:59.999Z", amount: "29" }).kind,
    ).toBe("unmatched");
    expect(
      judgeCryptoPayment([order({ status: "expired" })], {
        paidAt: "2027-02-16T00:00:00.000Z",
        amount: "29",
      }).kind,
    ).toBe("unmatched");
  });
});

describe("cryptoPeriodEnd：按 UTC 日历月位移，没那一天落月末", () => {
  it("月 / 季 / 年", () => {
    expect(cryptoPeriodEnd("2026-11-17T08:00:00.000Z", "month", 1)).toBe(
      "2026-12-17T08:00:00.000Z",
    );
    expect(cryptoPeriodEnd("2026-11-17T08:00:00.000Z", "month", 3)).toBe(
      "2027-02-17T08:00:00.000Z",
    );
    expect(cryptoPeriodEnd("2026-11-17T08:00:00.000Z", "year", 1)).toBe("2027-11-17T08:00:00.000Z");
  });
  it("1/31 + 1 月 = 2/28（平年）/ 2/29（闰年）", () => {
    expect(cryptoPeriodEnd("2027-01-31T00:00:00.000Z", "month", 1)).toBe(
      "2027-02-28T00:00:00.000Z",
    );
    expect(cryptoPeriodEnd("2028-01-31T00:00:00.000Z", "month", 1)).toBe(
      "2028-02-29T00:00:00.000Z",
    );
  });
});

describe("planCryptoCredit：入账后订阅怎么变", () => {
  const PAID = "2026-11-17T00:00:00.000Z";

  it("没有在用的加密订阅：新建，时段自 paid_at 起（晚到款同样自 paid_at 起）", () => {
    expect(
      planCryptoCredit({ price: PRO_MONTH, paidAt: PAID, existing: null, existingPrice: null }),
    ).toEqual({
      kind: "purchase",
      expireExisting: null,
      periodStart: PAID,
      periodEnd: "2026-12-17T00:00:00.000Z",
    });
  });

  it("占名额的旧订阅已到期：先置 expired 再新建", () => {
    const plan = planCryptoCredit({
      price: PRO_MONTH,
      paidAt: PAID,
      existing: {
        subscriptionId: "s-old",
        planKey: "pro",
        priceId: "p-pro-month",
        currentPeriodStart: "2026-10-01T00:00:00.000Z",
        currentPeriodEnd: "2026-11-01T00:00:00.000Z",
        accessUntil: "2026-11-01T00:00:00.000Z",
      },
      existingPrice: PRO_MONTH,
    });
    expect(plan).toMatchObject({ kind: "purchase", expireExisting: "s-old", periodStart: PAID });
  });

  it("同档仍有效：续期接在当期末之后", () => {
    expect(
      planCryptoCredit({
        price: PRO_MONTH,
        paidAt: PAID,
        existing: {
          subscriptionId: "s-pro",
          planKey: "pro",
          priceId: "p-pro-month",
          currentPeriodStart: "2026-11-07T00:00:00.000Z",
          currentPeriodEnd: "2026-12-07T00:00:00.000Z",
          accessUntil: "2026-12-07T00:00:00.000Z",
        },
        existingPrice: PRO_MONTH,
      }),
    ).toEqual({
      kind: "renewal",
      subscriptionId: "s-pro",
      periodStart: "2026-12-07T00:00:00.000Z",
      periodEnd: "2027-01-07T00:00:00.000Z",
    });
  });

  it("期内升级：旧档剩余价值按新档日价折天（prorateCryptoUpgrade，向下取整），旧订阅在 paid_at 结束", () => {
    // pro 30 USDC / 30 天 = 日价 1，剩 20 天 = 20；max 90 USDC / 30 天（11-17 → 12-17）= 日价 3 → 6.67 天 → 6 天。
    const plan = planCryptoCredit({
      price: MAX_MONTH,
      paidAt: PAID,
      existing: {
        subscriptionId: "s-pro",
        planKey: "pro",
        priceId: "p-pro-month",
        currentPeriodStart: "2026-11-07T00:00:00.000Z",
        currentPeriodEnd: "2026-12-07T00:00:00.000Z",
        accessUntil: "2026-12-07T00:00:00.000Z",
      },
      existingPrice: PRO_MONTH,
    });
    expect(plan).toEqual({
      kind: "upgrade",
      endExisting: "s-pro",
      convertedDays: 6,
      periodStart: PAID,
      periodEnd: "2026-12-23T00:00:00.000Z",
    });
  });
});
