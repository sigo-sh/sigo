// @vitest-environment jsdom
import {
  cloneElement,
  createContext,
  isValidElement,
  use,
  type ReactElement,
  type ReactNode,
} from "react";
import { i18n } from "@lingui/core";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { act, render } from "@/platform/i18n/renderWithI18n.fixture";

import { FundingChartLegend } from "./FundingChartLegend";
import { FundingRateChart } from "./FundingRateChart";
import { fundingRateGradientOffset } from "./fundingRateGradient";

const ChartWidthContext = createContext(640);
interface TooltipData {
  readonly active: boolean;
  readonly label: number | string | undefined;
  readonly payload: ReadonlyArray<{ readonly dataKey: string; readonly value?: string }>;
}
const TooltipDataContext = createContext<TooltipData>({
  active: true,
  label: Date.UTC(2026, 6, 29, 8),
  payload: [
    { dataKey: "cumulativeFundingRate", value: "0.90084" },
    { dataKey: "fundingRate", value: "0.01" },
  ],
});

vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  const ActualResponsiveContainer = actual.ResponsiveContainer;
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { readonly children: ReactElement }) => (
      <ActualResponsiveContainer width={use(ChartWidthContext)} height={320}>
        {children}
      </ActualResponsiveContainer>
    ),
    Tooltip: ({ content }: { readonly content?: ReactElement | ((props: never) => ReactNode) }) => {
      const tooltipProps = use(TooltipDataContext) as never;
      if (typeof content === "function") return content(tooltipProps);
      return isValidElement(content) ? cloneElement(content, tooltipProps) : null;
    },
  };
});

describe("FundingRateChart", () => {
  const originalTimezone = process.env["TZ"];

  afterEach(() => {
    act(() => i18n.activate("en"));
    if (originalTimezone === undefined) delete process.env["TZ"];
    else process.env["TZ"] = originalTimezone;
  });

  it("历史未就绪时不绘图，数据到达后可在同一实例挂载两条曲线", () => {
    const { container, rerender } = render(<FundingRateChart range="8h" rows={undefined} />);
    expect(container.childElementCount).toBe(0);
    rerender(
      <FundingRateChart
        range="8h"
        rows={[0, 1, 2].map((index) => ({
          time: Date.UTC(2026, 9, 1, index * 8),
          fundingRate: new BigNumber("0.0001"),
          cumulativeFundingRate: new BigNumber("0.0001").times(index + 1),
        }))}
      />,
    );
    expect(container.querySelectorAll(".recharts-line-curve")).toHaveLength(2);
  });

  it("实际 Recharts 在缩窄后筛选午夜标签并保留末端", () => {
    process.env["TZ"] = "UTC";
    const rows = Array.from({ length: 169 }, (_, index) => ({
      time: Date.UTC(2026, 9, 1, 14) + index * 60 * 60 * 1000,
      fundingRate: new BigNumber("0.0001"),
      cumulativeFundingRate: new BigNumber("0.0001").times(index + 1),
    }));
    const { container, rerender } = render(
      <ChartWidthContext value={640}>
        <FundingRateChart range="8h" rows={rows} />
      </ChartWidthContext>,
    );
    const wideTicks = [...container.querySelectorAll('text[orientation="bottom"]')];
    expect(wideTicks.length).toBeGreaterThan(1);
    expect(wideTicks[0]?.textContent).toBe("02/10");
    expect(wideTicks.at(-1)?.textContent).toBe("08/10");

    rerender(
      <ChartWidthContext value={240}>
        <FundingRateChart range="8h" rows={rows} />
      </ChartWidthContext>,
    );
    const narrowTicks = [...container.querySelectorAll('text[orientation="bottom"]')];
    expect(narrowTicks.length).toBeGreaterThan(0);
    expect(narrowTicks.length).toBeLessThan(wideTicks.length);
    expect(narrowTicks.at(-1)?.textContent).toBe("08/10");
    const coordinates = narrowTicks.map((tick) => Number(tick.getAttribute("x")));
    for (let index = 1; index < coordinates.length; index++) {
      expect(coordinates[index]! - coordinates[index - 1]!).toBeGreaterThanOrEqual(40);
    }
  });

  it.each([
    { rates: [], expected: "100%", caseName: "空序列" },
    { rates: ["0", "0"], expected: "100%", caseName: "全零" },
    { rates: ["0.0001", "0.0002"], expected: "100%", caseName: "全正" },
    { rates: ["-0.0001", "-0.0002"], expected: "0%", caseName: "全负" },
    {
      rates: ["0.0001", "-0.0002"],
      expected: "33.333333333333333333%",
      caseName: "跨零且比例不能整除",
    },
  ])("$caseName 时返回正确的 0 轴渐变分界", ({ rates, expected }) => {
    expect(fundingRateGradientOffset(rates.map((rate) => new BigNumber(rate)))).toBe(expected);
  });

  it("资金费率跨过 0 轴时按数值范围分割涨跌色", () => {
    const { container } = render(
      <FundingRateChart
        range="8h"
        rows={[
          {
            time: Date.UTC(2026, 7, 20, 0),
            fundingRate: new BigNumber("0.0003"),
            cumulativeFundingRate: new BigNumber("0.0003"),
          },
          {
            time: Date.UTC(2026, 7, 20, 1),
            fundingRate: new BigNumber("-0.0001"),
            cumulativeFundingRate: new BigNumber("0.0002"),
          },
          {
            time: Date.UTC(2026, 7, 20, 2),
            fundingRate: new BigNumber("0.0002"),
            cumulativeFundingRate: new BigNumber("0.0004"),
          },
        ]}
      />,
    );

    const gradient = container.querySelector("linearGradient");
    const stops = gradient?.querySelectorAll("stop");
    expect(stops).toHaveLength(2);
    expect(stops?.[0]?.getAttribute("offset")).toBe("75%");
    expect(stops?.[0]?.getAttribute("stop-color")).toBe("var(--long)");
    expect(stops?.[1]?.getAttribute("offset")).toBe("75%");
    expect(stops?.[1]?.getAttribute("stop-color")).toBe("var(--short)");
    const fundingRateLine = container.querySelector('path[stroke^="url("]');
    expect(fundingRateLine?.getAttribute("stroke-width")).toBe("1.5");
    const curves = container.querySelectorAll(".recharts-line-curve");
    expect(curves).toHaveLength(2);
    for (const curve of curves) expect(curve.getAttribute("d")).toMatch(/^M.+C/);

    const zeroLine = container.querySelector(".recharts-reference-line line");
    expect(zeroLine?.getAttribute("stroke-dasharray")).toBe("1 4");
    const zeroTickTransform = [...container.querySelectorAll('text[orientation="left"]')]
      .find((tick) => tick.textContent === "0.00%")
      ?.getAttribute("y");
    expect(zeroTickTransform).toBeDefined();
    expect(zeroLine?.getAttribute("y1")).toBe(zeroTickTransform);
    expect(zeroLine?.getAttribute("y2")).toBe(zeroTickTransform);
    const cumulativeZeroTick = [...container.querySelectorAll('text[orientation="right"]')].find(
      (tick) => tick.textContent === "0.00%",
    );
    expect(cumulativeZeroTick).toBeDefined();
    expect(cumulativeZeroTick?.getAttribute("y")).toBe(zeroTickTransform);
  });

  it("累计资金费率线与图例共用亮中性色，两图例标记各宽 12px", () => {
    const { container } = render(
      <>
        <FundingChartLegend />
        <FundingRateChart
          range="8h"
          rows={[
            {
              time: Date.UTC(2026, 7, 20, 0),
              fundingRate: new BigNumber("0.0001"),
              cumulativeFundingRate: new BigNumber("0.0001"),
            },
            {
              time: Date.UTC(2026, 7, 20, 1),
              fundingRate: new BigNumber("0.0002"),
              cumulativeFundingRate: new BigNumber("0.0003"),
            },
          ]}
        />
      </>,
    );

    expect(
      container.querySelector('path[stroke="var(--color-secondary-foreground)"]'),
    ).not.toBeNull();
    const cumulativeSwatch = container.querySelector(".bg-foreground");
    expect(cumulativeSwatch?.classList.contains("w-3")).toBe(true);
    const fundingSwatch = container.querySelector(".bg-long")?.parentElement;
    expect(fundingSwatch?.classList.contains("w-3")).toBe(true);
  });

  it.each([
    { caseName: "全正", rates: ["0.0001", "0.0003", "0.0002"] },
    { caseName: "全负", rates: ["-0.0001", "-0.0003", "-0.0002"] },
  ])("$caseName 时 0 参考线受图内 clip 限制", ({ rates }) => {
    const { container } = render(
      <FundingRateChart
        range="8h"
        rows={rates.map((rate, index) => ({
          time: Date.UTC(2026, 7, 20, index),
          fundingRate: new BigNumber(rate),
          cumulativeFundingRate: new BigNumber(rate),
        }))}
      />,
    );
    const zeroLine = container.querySelector(".recharts-reference-line line");
    expect(zeroLine).not.toBeNull();
    expect(zeroLine?.getAttribute("clip-path")).toMatch(/^url\(#.+\)$/);
  });

  it.each([
    { timezone: "Asia/Shanghai", expectedTime: "Jul 29, 16:00" },
    { timezone: "UTC", expectedTime: "Jul 29, 08:00" },
  ])(
    "tooltip 在 $timezone 按本地时间展示官方行序、排版与四位精度",
    ({ timezone, expectedTime }) => {
      process.env["TZ"] = timezone;

      const { getByRole } = render(
        <FundingRateChart
          range="8h"
          rows={[
            {
              time: Date.UTC(2026, 6, 29, 8),
              fundingRate: new BigNumber("0.0001"),
              cumulativeFundingRate: new BigNumber("0.0090084"),
            },
          ]}
        />,
      );

      expect(getByRole("tooltip").textContent).toBe(
        `${expectedTime}Funding Rate0.0100%Cumulative Funding Rate0.9008%`,
      );
    },
  );

  it.each(["en-US", "zh-CN", "th-TH"])("tooltip 按 %s 和三档选择短日期", (locale) => {
    i18n.load(locale, {});
    act(() => i18n.activate(locale));
    for (const range of ["1h", "8h", "1d"] as const) {
      const view = render(<FundingRateChart rows={[]} range={range} />);
      const expected = new Intl.DateTimeFormat(`${locale}-u-ca-gregory-hc-h23`, {
        month: "short",
        day: "numeric",
        ...(range === "1d" ? {} : { hour: "2-digit", minute: "2-digit" }),
      }).format(Date.UTC(2026, 6, 29, 8));
      try {
        expect(view.getByRole("tooltip").firstElementChild?.textContent).toBe(expected);
      } finally {
        view.unmount();
      }
    }
  });

  it.each([
    {
      funding: "-0.01234",
      cumulative: "0.90084",
      fundingColor: "text-short",
      cumulativeColor: "text-long",
    },
    {
      funding: "0.01234",
      cumulative: "-0.90084",
      fundingColor: "text-long",
      cumulativeColor: "text-short",
    },
    { funding: "0", cumulative: "-0", fundingColor: "text-long", cumulativeColor: "text-long" },
  ])(
    "两条费率独立判符号、零为涨色并按单行左右排版 $funding/$cumulative",
    ({ funding, cumulative, fundingColor, cumulativeColor }) => {
      const view = render(
        <TooltipDataContext
          value={{
            active: true,
            label: Date.UTC(2026, 6, 29, 8),
            payload: [
              { dataKey: "cumulativeFundingRate", value: cumulative },
              { dataKey: "fundingRate", value: funding },
            ],
          }}
        >
          <FundingRateChart rows={[]} range="8h" />
        </TooltipDataContext>,
      );
      const [, fundingRow, cumulativeRow] = Array.from(view.getByRole("tooltip").children);
      for (const row of [fundingRow, cumulativeRow]) {
        expect(row?.getAttribute("class")).toContain("flex items-center justify-between gap-3");
        expect(row?.firstElementChild?.getAttribute("class")).toContain("text-muted-foreground");
      }
      expect(fundingRow?.lastElementChild?.getAttribute("class")).toContain(fundingColor);
      expect(cumulativeRow?.lastElementChild?.getAttribute("class")).toContain(cumulativeColor);
    },
  );

  it.each([
    { active: false, label: 1, payload: [] },
    { active: true, label: undefined, payload: [] },
    { active: true, label: 1, payload: [{ dataKey: "fundingRate", value: "0" }] },
  ])("未激活/缺时间或缺序列不展示不可信读数", (data) => {
    const view = render(
      <TooltipDataContext value={data}>
        <FundingRateChart rows={[]} range="8h" />
      </TooltipDataContext>,
    );
    expect(view.queryByRole("tooltip")).toBeNull();
  });
});
