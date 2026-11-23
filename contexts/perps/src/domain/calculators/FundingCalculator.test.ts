import { describe, expect, it } from "vitest";

import {
  calc8hFundingRate,
  calcFundingPayment,
  clampHourlyFundingRate,
  HL_FUNDING_CAP_HOURLY,
  HL_INTEREST_RATE_8H,
  HL_PREMIUM_CLAMP_8H,
  hourlyFromEightHour,
  nextHourlyFundingTs,
  sumFundingPayments,
} from "./FundingCalculator";

const HOUR = 60 * 60 * 1000;

describe("FundingCalculator — 协议常量", () => {
  it("HL 默认 8h interest = 0.01%", () => {
    expect(HL_INTEREST_RATE_8H.toFixed()).toBe("0.0001");
  });

  it("HL 默认 8h clamp = ±0.05%", () => {
    expect(HL_PREMIUM_CLAMP_8H.toFixed()).toBe("0.0005");
  });

  it("HL hourly cap = ±4%", () => {
    expect(HL_FUNDING_CAP_HOURLY.toFixed()).toBe("0.04");
  });
});

describe("FundingCalculator — calc8hFundingRate（HL doc worked example）", () => {
  it("HL doc: Premium 1%, Interest 0.01% → 8h rate = 0.95%", () => {
    // diff = 0.0001 - 0.01 = -0.0099 → clamp(-0.0099, -0.0005, +0.0005) = -0.0005
    // F = 0.01 + (-0.0005) = 0.0095
    const r = calc8hFundingRate({ averagePremium: "0.01" });
    expect(r.toFixed()).toBe("0.0095");
  });

  it("Premium 接近 0 → clamp 不触发，F ≈ premium + (interest - premium) = interest", () => {
    // premium = 0.0001（= interest），diff = 0 → clamped = 0 → F = premium + 0 = 0.0001
    const r = calc8hFundingRate({ averagePremium: "0.0001" });
    expect(r.toFixed()).toBe("0.0001");
  });

  it("Premium 负（spot > perp）→ clamp 上界 +0.05%", () => {
    // premium = -0.01, diff = 0.0001 - (-0.01) = 0.0101 → clamp → +0.0005
    // F = -0.01 + 0.0005 = -0.0095
    const r = calc8hFundingRate({ averagePremium: "-0.01" });
    expect(r.toFixed()).toBe("-0.0095");
  });

  it("自定义 interestRate / clamp（HIP-3 风格）", () => {
    // premium = 0.005, interest = 0, clamp 0.001
    // diff = -0.005 → clamp(-0.005, -0.001, 0.001) = -0.001
    // F = 0.005 - 0.001 = 0.004
    const r = calc8hFundingRate({
      averagePremium: "0.005",
      interestRate: "0",
      clamp: "0.001",
    });
    expect(r.toFixed()).toBe("0.004");
  });

  it("空串 / NaN 安全归 0", () => {
    expect(calc8hFundingRate({ averagePremium: "" }).toFixed()).toBe("0.0001"); // = interest
    expect(calc8hFundingRate({ averagePremium: "abc" }).toFixed()).toBe("0.0001");
  });
});

describe("FundingCalculator — hourlyFromEightHour", () => {
  it("HL doc: 0.95% 8h → 0.11875% hourly", () => {
    expect(hourlyFromEightHour("0.0095").toFixed()).toBe("0.0011875");
  });

  it("0 → 0", () => {
    expect(hourlyFromEightHour("0").toFixed()).toBe("0");
  });
});

describe("FundingCalculator — clampHourlyFundingRate", () => {
  it("absolute < 4%/h 不变", () => {
    expect(clampHourlyFundingRate("0.001").toFixed()).toBe("0.001");
    expect(clampHourlyFundingRate("-0.001").toFixed()).toBe("-0.001");
  });

  it("> 4%/h → 0.04", () => {
    expect(clampHourlyFundingRate("0.05").toFixed()).toBe("0.04");
  });

  it("< -4%/h → -0.04", () => {
    expect(clampHourlyFundingRate("-0.05").toFixed()).toBe("-0.04");
  });

  it("边界值 4% 不再夹", () => {
    expect(clampHourlyFundingRate("0.04").toFixed()).toBe("0.04");
    expect(clampHourlyFundingRate("-0.04").toFixed()).toBe("-0.04");
  });
});

describe("FundingCalculator — calcFundingPayment（HL doc fixture + 4 个符号方向）", () => {
  it("HL doc: long 10 contracts × oracle $10000 × hourly 0.0011875 = $118.75 应付", () => {
    const p = calcFundingPayment({
      signedSize: "10",
      oraclePrice: "10000",
      fundingRate: "0.0011875",
    });
    expect(p.toFixed()).toBe("118.75");
  });

  it("long, rate > 0 → 用户应付（正）", () => {
    const p = calcFundingPayment({ signedSize: "1", oraclePrice: "100", fundingRate: "0.01" });
    expect(p.toFixed()).toBe("1");
  });

  it("long, rate < 0 → 用户应收（负）", () => {
    const p = calcFundingPayment({ signedSize: "1", oraclePrice: "100", fundingRate: "-0.01" });
    expect(p.toFixed()).toBe("-1");
  });

  it("short, rate > 0 → 用户应收（负）", () => {
    const p = calcFundingPayment({ signedSize: "-1", oraclePrice: "100", fundingRate: "0.01" });
    expect(p.toFixed()).toBe("-1");
  });

  it("short, rate < 0 → 用户应付（正）", () => {
    const p = calcFundingPayment({ signedSize: "-1", oraclePrice: "100", fundingRate: "-0.01" });
    expect(p.toFixed()).toBe("1");
  });

  it("flat size = 0 → payment = 0", () => {
    expect(
      calcFundingPayment({ signedSize: "0", oraclePrice: "100", fundingRate: "0.01" }).toFixed(),
    ).toBe("0");
  });

  it("BigNumber 精度：0.1 × 10000 × 0.001 = 1（无浮点误差）", () => {
    expect(
      calcFundingPayment({
        signedSize: "0.1",
        oraclePrice: "10000",
        fundingRate: "0.001",
      }).toFixed(),
    ).toBe("1");
  });
});

describe("FundingCalculator — nextHourlyFundingTs（HL 每小时整点结算）", () => {
  it("小时中间（+90min）→ 滚到下一整点", () => {
    // 1.5h past epoch → ceil 到 2h 边界
    expect(nextHourlyFundingTs(90 * 60 * 1000)).toBe(2 * HOUR);
  });

  it("正好整点 → 返回该整点（口径同 MarketHeader ceil，倒计时该秒归 0）", () => {
    expect(nextHourlyFundingTs(HOUR)).toBe(HOUR);
    expect(nextHourlyFundingTs(0)).toBe(0);
  });

  it("整点后 1ms → 跳到下一整点", () => {
    expect(nextHourlyFundingTs(HOUR + 1)).toBe(2 * HOUR);
  });

  it("临近整点（差 1s）→ 本整点边界", () => {
    expect(nextHourlyFundingTs(HOUR - 1000)).toBe(HOUR);
  });
});

describe("FundingCalculator — sumFundingPayments", () => {
  it("累加用户视角 deltas", () => {
    expect(sumFundingPayments(["1.5", "-0.3", "2"]).toFixed()).toBe("3.2");
  });

  it("空数组 → 0", () => {
    expect(sumFundingPayments([]).toFixed()).toBe("0");
  });

  it("过滤 NaN（safeBN 守卫）", () => {
    expect(sumFundingPayments(["1", "abc", "2"]).toFixed()).toBe("3");
  });
});
