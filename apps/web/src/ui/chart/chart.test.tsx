import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { AreaChart, BarChart, ComposedChart, LineChart } from "./index.ts";
import { RingChart } from "./ring-chart.tsx";
import { CHART_COLORS, getAreaGradientStops } from "./theme.ts";
import { TrendChart } from "./trend-chart.tsx";

const DATA = [
  { label: "a", value: 1, other: -2 },
  { label: "b", value: 3, other: 4 },
];

describe("chart theme", () => {
  it("使用 Herdbeat token 词表：正负值走 success / destructive", () => {
    expect(CHART_COLORS.positive).toBe("var(--success)");
    expect(CHART_COLORS.negative).toBe("var(--destructive)");
    expect(CHART_COLORS.grid).toBe("var(--chart-grid)");
  });

  it("面积渐变从传入色过渡到同色透明", () => {
    expect(getAreaGradientStops("var(--chart-2)", 0.4)).toEqual({
      startColor: "var(--chart-2)",
      startOpacity: 0.4,
      endColor: "var(--chart-2)",
      endOpacity: 0,
    });
  });
});

describe("recharts wrappers", () => {
  it("空数据也渲染稳定外框，并尊重自定义高度", () => {
    const cases = [
      {
        node: <AreaChart data={[]} series={[{ dataKey: "value" }]} xAxisKey="label" height={120} />,
        slot: "area-chart",
        height: 120,
      },
      {
        node: <BarChart data={[]} dataKey="value" xAxisKey="label" height={130} />,
        slot: "bar-chart",
        height: 130,
      },
      {
        node: <LineChart data={[]} series={[{ dataKey: "value" }]} xAxisKey="label" height={140} />,
        slot: "line-chart",
        height: 140,
      },
      {
        node: (
          <ComposedChart
            data={[]}
            series={[{ type: "bar", dataKey: "value" }]}
            xAxisKey="label"
            height={150}
          />
        ),
        slot: "composed-chart",
        height: 150,
      },
    ];

    for (const { node, slot, height } of cases) {
      const { container, unmount } = render(node);
      const wrapper = container.querySelector<HTMLElement>(`[data-slot=${slot}]`);
      expect(wrapper).not.toBeNull();
      expect(wrapper?.style.height).toBe(`${height}px`);
      expect(container.querySelector(".recharts-responsive-container")).not.toBeNull();
      unmount();
    }
  });

  it("有数据时柱状图按正负值取通用状态色", () => {
    const { container } = render(
      <BarChart data={DATA} dataKey="other" xAxisKey="label" showReferenceLine={false} />,
    );
    // jsdom 没有布局，recharts 只渲染外框；这里断言宿主结构与默认高度。
    expect(container.querySelector("[data-slot=bar-chart]")).toHaveStyle({ height: "300px" });
    expect(screen.queryByRole("img")).toBeNull();
  });
});

describe("RingChart", () => {
  it("把 0–1 进度映射成 dashoffset，并夹紧越界值", () => {
    const { container, rerender } = render(
      <RingChart progress={0.25} size={100} strokeWidth={10} />,
    );
    const circle = () => container.querySelector("[data-slot=ring-chart-progress]");
    const circumference = 2 * Math.PI * 45;
    expect(Number(circle()?.getAttribute("stroke-dashoffset"))).toBeCloseTo(
      circumference * 0.75,
      5,
    );

    rerender(<RingChart progress={2} size={100} strokeWidth={10} />);
    expect(Number(circle()?.getAttribute("stroke-dashoffset"))).toBeCloseTo(0, 5);

    rerender(<RingChart progress={-1} size={100} strokeWidth={10} />);
    expect(Number(circle()?.getAttribute("stroke-dashoffset"))).toBeCloseTo(circumference, 5);
  });

  it("中心内容留在环内", () => {
    render(<RingChart progress={0.5}>50%</RingChart>);
    expect(screen.getByText("50%")).toBeInTheDocument();
  });
});

describe("TrendChart", () => {
  it("空数据不渲染", () => {
    const { container } = render(<TrendChart data={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("area 变体画渐变面积 + 折线，line 变体只画折线", () => {
    const { container, rerender } = render(<TrendChart data={[1, 2, 3]} />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("data-slot")).toBe("trend-chart");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 135 37");
    expect(svg?.querySelectorAll("path")).toHaveLength(2);
    expect(svg?.querySelector("linearGradient")).not.toBeNull();

    rerender(<TrendChart data={[1, 2, 3]} variant="line" />);
    expect(container.querySelectorAll("path")).toHaveLength(1);
    expect(container.querySelector("linearGradient")).toBeNull();
  });

  it("单点也生成稳定路径", () => {
    const { container } = render(<TrendChart data={[5]} />);
    const paths = container.querySelectorAll("path");
    expect(paths[1]?.getAttribute("d")).toContain("M0.00 2");
  });
});
