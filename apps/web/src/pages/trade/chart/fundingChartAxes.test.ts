import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it } from "vitest";

import {
  formatFundingAxisDate,
  formatFundingAxisPercent,
  getFundingAxisScale,
  selectFundingXAxisTicks,
} from "./fundingChartAxes";

const HOUR_MS = 60 * 60 * 1000;
const originalTimezone = process.env["TZ"];

afterEach(() => {
  if (originalTimezone === undefined) delete process.env["TZ"];
  else process.env["TZ"] = originalTimezone;
});

describe("formatFundingAxisDate", () => {
  it.each([
    { timezone: "UTC", expected: "03/08" },
    { timezone: "Asia/Shanghai", expected: "04/08" },
    { timezone: "America/New_York", expected: "03/08" },
  ])("在 $timezone 以本地日月补零为 $expected", ({ timezone, expected }) => {
    process.env["TZ"] = timezone;
    expect(formatFundingAxisDate(Date.UTC(2026, 7, 3, 16))).toBe(expected);
  });
});

describe("selectFundingXAxisTicks", () => {
  it.each(["UTC", "Asia/Shanghai"])(
    "%s 的残缺首日不入候选，七天窗口的整日边界不漏日",
    (timezone) => {
      process.env["TZ"] = timezone;
      const start = new Date(2026, 9, 1, 14).getTime();
      const timestamps = Array.from({ length: 169 }, (_, index) => start + index * HOUR_MS);
      expect(selectFundingXAxisTicks(timestamps)).toEqual(
        Array.from({ length: 7 }, (_, index) => new Date(2026, 9, index + 2).getTime()),
      );
    },
  );

  it("空序列与不足一天的单点只保留恰为午夜的候选", () => {
    process.env["TZ"] = "Asia/Shanghai";
    const midnight = new Date(2026, 9, 1).getTime();
    expect(selectFundingXAxisTicks([])).toEqual([]);
    expect(selectFundingXAxisTicks([midnight])).toEqual([midnight]);
    expect(selectFundingXAxisTicks([midnight + HOUR_MS])).toEqual([]);
  });

  it("稀疏乱序行按实际 min/max 补齐日历，不依赖行内存在午夜", () => {
    process.env["TZ"] = "Asia/Shanghai";
    const first = new Date(2026, 9, 1, 14).getTime();
    const last = new Date(2026, 9, 5, 8).getTime();
    expect(
      selectFundingXAxisTicks([last, first, new Date(2026, 9, 3, 12).getTime(), first]),
    ).toEqual([2, 3, 4, 5].map((day) => new Date(2026, 9, day).getTime()));
  });

  it("首尾恰为午夜均包含，末尾差一毫秒不越界", () => {
    process.env["TZ"] = "UTC";
    const first = Date.UTC(2026, 9, 1);
    const last = Date.UTC(2026, 9, 3);
    expect(selectFundingXAxisTicks([first, last])).toEqual([first, Date.UTC(2026, 9, 2), last]);
    expect(selectFundingXAxisTicks([first, last - 1])).toEqual([first, Date.UTC(2026, 9, 2)]);
  });

  it.each([
    { name: "春季", month: 2, firstDay: 6, hours: [24, 24, 23, 24] },
    { name: "秋季", month: 9, firstDay: 30, hours: [24, 24, 25, 24] },
  ])("New York $name DST 按日历午夜推进", ({ month, firstDay, hours }) => {
    process.env["TZ"] = "America/New_York";
    const midnights = Array.from({ length: 5 }, (_, index) =>
      new Date(2026, month, firstDay + index).getTime(),
    );
    const ticks = selectFundingXAxisTicks([midnights[0]!, midnights[4]!]);
    expect(ticks).toEqual(midnights);
    expect(ticks.slice(1).map((time, index) => (time - ticks[index]!) / HOUR_MS)).toEqual(hours);
  });
});

describe("formatFundingAxisPercent", () => {
  it.each([
    { value: "0", step: "0.001", expected: "0.00%" },
    { value: "0.001", step: "0.001", expected: "0.001%" },
    { value: "0.005", step: "0.001", expected: "0.005%" },
    { value: "0.01", step: "0.01", expected: "0.01%" },
    { value: "-0.2", step: "0.1", expected: "-0.20%" },
  ])("以 $step 步长将 $value 格式化为 $expected", ({ value, step, expected }) => {
    expect(formatFundingAxisPercent(value, step)).toBe(expected);
  });

  it("同一 tick 随显示步长保留不同精度", () => {
    expect(formatFundingAxisPercent("0.01", "0.001")).toBe("0.010%");
    expect(formatFundingAxisPercent("0.01", "0.01")).toBe("0.01%");
  });
});

function cumulativeValues(rates: ReadonlyArray<string>): string[] {
  let cumulative = new BigNumber(0);
  return rates.map((rate) => {
    cumulative = cumulative.plus(rate);
    return cumulative.toFixed();
  });
}

function zeroPosition(domain: [number, number]): BigNumber {
  return new BigNumber(domain[0]).negated().dividedBy(new BigNumber(domain[1]).minus(domain[0]));
}

describe("getFundingAxisScale", () => {
  it("全零与空序列按百分比单位保留 ±52.5 domain、±50 ticks", () => {
    for (const values of [["0", "0"], []]) {
      const { fundingAxisScale, cumulativeAxisScale } = getFundingAxisScale(values, values);
      for (const scale of [fundingAxisScale, cumulativeAxisScale]) {
        expect(scale.domain).toEqual([-52.5, 52.5]);
        expect(scale.ticks).toEqual([-50, 0, 50]);
        expect(scale.step.toFixed()).toBe("50");
      }
    }
  });

  it.each([
    {
      name: "全正",
      rates: ["0", "0.1", "0.2"],
      rateDomain: [0, 0.21],
      cumulativeDomain: [0, 0.315],
    },
    {
      name: "全负",
      rates: ["0", "-0.1", "-0.2"],
      rateDomain: [-0.21, 0],
      cumulativeDomain: [-0.315, 0],
    },
  ])("$name 的 domain 只留 5% 空白且停在零边界", ({ rates, rateDomain, cumulativeDomain }) => {
    const { fundingAxisScale, cumulativeAxisScale } = getFundingAxisScale(
      rates,
      cumulativeValues(rates),
    );
    expect(fundingAxisScale.domain).toEqual(rateDomain);
    expect(cumulativeAxisScale.domain).toEqual(cumulativeDomain);
  });

  it.each([
    { name: "累计全负、单期正负混合", rates: ["-4", "1", "-2"] },
    { name: "累计全正、单期正负混合", rates: ["4", "-1", "2"] },
    { name: "累计穿零、各轴最大幅度来自不同侧", rates: ["-2", "5", "-4", "-4", "1"] },
    { name: "零加全正", rates: ["0", "1", "2"] },
    { name: "零加全负", rates: ["0", "-1", "-2"] },
    { name: "不能整除的正负比", rates: ["3", "-7", "2"] },
  ])("$name 时共享零位置并包住两轴的所有累计点", ({ rates }) => {
    const cumulative = cumulativeValues(rates);
    const { fundingAxisScale, cumulativeAxisScale } = getFundingAxisScale(rates, cumulative);
    expect(
      zeroPosition(fundingAxisScale.domain)
        .minus(zeroPosition(cumulativeAxisScale.domain))
        .abs()
        .lt("1e-15"),
    ).toBe(true);
    for (const [values, scale] of [
      [rates, fundingAxisScale],
      [cumulative, cumulativeAxisScale],
    ] as const) {
      for (const value of values) {
        expect(new BigNumber(value).gte(new BigNumber(scale.domain[0]).minus("1e-15"))).toBe(true);
        expect(new BigNumber(value).lte(new BigNumber(scale.domain[1]).plus("1e-15"))).toBe(true);
      }
      for (const tick of scale.ticks) {
        expect(
          new BigNumber(tick).gte(new BigNumber(scale.domain[0]).minus(scale.step.times("1e-9"))),
        ).toBe(true);
        expect(
          new BigNumber(tick).lte(new BigNumber(scale.domain[1]).plus(scale.step.times("1e-9"))),
        ).toBe(true);
      }
      expect(
        Object.is(
          scale.ticks.find((tick) => tick === 0),
          -0,
        ),
      ).toBe(false);
    }
  });

  // 同形合成输入，累计从 0 逐项求和；预期刻度独立来自官方 Ux 回放，不冒充实时市场数据。
  it.each([
    {
      name: "ETH 1h",
      rates: [...Array<string>(100).fill("-0.03"), "0.0024"],
      rateTicks: [-0.03, -0.02, -0.01, 0],
      cumulativeTicks: [-3, -2, -1, 0],
    },
    {
      name: "ETH 8h",
      rates: [...Array<string>(19).fill("-0.78"), "0.08666666666666666667"],
      rateTicks: [-0.8, -0.6, -0.4, -0.2, 0],
      cumulativeTicks: [-15, -10, -5, 0],
    },
    {
      name: "ETH D",
      rates: [...Array<string>(4).fill("-5.5"), ...Array<string>(9).fill("6.875"), "1.125"],
      rateTicks: [-5, 0, 5],
      cumulativeTicks: [-20, 0, 20, 40],
    },
    {
      name: "BTC 8h",
      rates: ["-0.28", ...Array<string>(11).fill("1.45")],
      rateTicks: [0, 0.5, 1, 1.5],
      cumulativeTicks: [0, 5, 10, 15],
    },
  ])("$name 同形场景的 ticks 与官方算法一致", ({ rates, rateTicks, cumulativeTicks }) => {
    const { fundingAxisScale, cumulativeAxisScale } = getFundingAxisScale(
      rates,
      cumulativeValues(rates),
    );
    expect(fundingAxisScale.ticks).toEqual(rateTicks);
    expect(cumulativeAxisScale.ticks).toEqual(cumulativeTicks);
  });

  it("range/5 不采用旧 2.5 阶梯，domain 不吸附，十进制刻度无漂移", () => {
    const { fundingAxisScale } = getFundingAxisScale(["0", "0.001"], ["0", "0.001"]);
    expect(fundingAxisScale.domain).toEqual([0, 0.00105]);
    expect(fundingAxisScale.step.toFixed()).toBe("0.0005");
    expect(fundingAxisScale.ticks).toEqual([0, 0.0005, 0.001]);
    const { fundingAxisScale: decimalScale } = getFundingAxisScale(["0", "0.3"], ["0", "0.3"]);
    expect(decimalScale.domain).toEqual([0, 0.315]);
    expect(decimalScale.ticks).toEqual([0, 0.1, 0.2, 0.3]);
  });
});
