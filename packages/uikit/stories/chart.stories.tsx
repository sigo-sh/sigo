import type { Meta, StoryObj } from "@storybook/react-vite";

import {
  AreaChart,
  BarChart,
  CHART_COLORS,
  ComposedChart,
  LineChart,
  RingChart,
  TrendChart,
} from "../src/chart";

const meta: Meta = {
  title: "BASE COMPONENTS/Chart",
  tags: ["autodocs"],
};

export default meta;
type Story = StoryObj;

// ---- 模拟数据 ----

const timeSeriesData = Array.from({ length: 30 }, (_, i) => {
  const date = new Date();
  date.setDate(date.getDate() - (29 - i));
  return {
    date: `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
    value: Math.round(1000 + Math.random() * 500 + i * 20),
    value2: Math.round(800 + Math.random() * 400 + i * 15),
  };
});

const pnlData = Array.from({ length: 14 }, (_, i) => {
  const date = new Date();
  date.setDate(date.getDate() - (13 - i));
  return {
    date: `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
    pnl: Math.round((Math.random() - 0.45) * 1000),
  };
});

const composedData = Array.from({ length: 20 }, (_, i) => {
  const date = new Date();
  date.setDate(date.getDate() - (19 - i));
  const dailyPnl = Math.round((Math.random() - 0.4) * 500);
  return {
    date: `${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
    dailyPnl,
    cumulativePnl: pnlData
      .slice(0, Math.min(i + 1, pnlData.length))
      .reduce((sum, d) => sum + d.pnl, 0),
  };
});

const trendDataUp = Array.from({ length: 24 }, (_, i) =>
  Math.round(50 + i * 3 + (Math.random() - 0.3) * 20),
);
const trendDataDown = Array.from({ length: 24 }, (_, i) =>
  Math.round(150 - i * 3 + (Math.random() - 0.5) * 20),
);

// ---- Stories ----

/** 折线图：展示带坐标轴和网格的折线 */
export const LineChartDemo: Story = {
  name: "Line Chart",
  render: () => (
    <div className="bg-card w-full rounded-xl p-4">
      <h3 className="text-foreground mb-4 text-sm font-medium">Account Equity</h3>
      <LineChart
        data={timeSeriesData}
        series={[
          { dataKey: "value" },
          { dataKey: "value2", color: CHART_COLORS.axis, strokeWidth: 1 },
        ]}
        xAxisKey="date"
        showGrid
        height={240}
      />
    </div>
  ),
};

/** 面积图：带渐变填充的折线，适用于展示趋势 */
export const AreaChartDemo: Story = {
  name: "Area Chart",
  render: () => (
    <div className="bg-card w-full rounded-xl p-4">
      <h3 className="text-foreground mb-4 text-sm font-medium">Cumulative PnL</h3>
      <AreaChart
        data={timeSeriesData}
        series={[{ dataKey: "value" }]}
        xAxisKey="date"
        height={240}
      />
    </div>
  ),
};

/** 柱状图：正负值自动区分涨跌颜色 */
export const BarChartDemo: Story = {
  name: "Bar Chart (PnL)",
  render: () => (
    <div className="bg-card w-full rounded-xl p-4">
      <h3 className="text-foreground mb-4 text-sm font-medium">Daily PnL</h3>
      <BarChart data={pnlData} dataKey="pnl" xAxisKey="date" barSize={10} height={240} />
    </div>
  ),
};

/** 柱状图：单一颜色 */
export const BarChartSingleColor: Story = {
  name: "Bar Chart (Single Color)",
  render: () => (
    <div className="bg-card w-full rounded-xl p-4">
      <h3 className="text-foreground mb-4 text-sm font-medium">Volume</h3>
      <BarChart
        data={timeSeriesData}
        dataKey="value"
        xAxisKey="date"
        color={CHART_COLORS.primary}
        barSize={10}
        showReferenceLine={false}
        height={240}
      />
    </div>
  ),
};

/** 组合图：柱状 + 折线叠加 */
export const ComposedChartDemo: Story = {
  name: "Composed Chart (Bar + Line)",
  render: () => (
    <div className="bg-card w-full rounded-xl p-4">
      <h3 className="text-foreground mb-4 text-sm font-medium">Daily PnL + Cumulative</h3>
      <ComposedChart
        data={composedData}
        series={[
          { type: "bar", dataKey: "dailyPnl", barSize: 10 },
          { type: "line", dataKey: "cumulativePnl", color: CHART_COLORS.axis, strokeWidth: 1 },
        ]}
        xAxisKey="date"
        showReferenceLine
        height={240}
      />
    </div>
  ),
};

/** 组合图：面积 + 柱状叠加 */
export const ComposedChartAreaBar: Story = {
  name: "Composed Chart (Area + Bar)",
  render: () => (
    <div className="bg-card w-full rounded-xl p-4">
      <h3 className="text-foreground mb-4 text-sm font-medium">Area + Bar Overlay</h3>
      <ComposedChart
        data={composedData}
        series={[
          { type: "area", dataKey: "cumulativePnl", fillOpacity: 0.2 },
          { type: "bar", dataKey: "dailyPnl", barSize: 10 },
        ]}
        xAxisKey="date"
        showReferenceLine
        height={240}
      />
    </div>
  ),
};

/** 迷你趋势图（area 变体）：带渐变填充，用于列表/卡片中展示涨跌趋势 */
export const TrendChartArea: Story = {
  name: "Trend Chart - Area",
  render: () => (
    <div className="bg-card flex items-center gap-8 rounded-xl p-4">
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">Long (+2.5%)</span>
        <TrendChart data={trendDataUp} variant="area" width={240} height={71} />
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">Short (-1.3%)</span>
        <TrendChart
          data={trendDataDown}
          variant="area"
          strokeColor="#F6465D"
          width={240}
          height={71}
        />
      </div>
    </div>
  ),
};

/** 迷你趋势图（line 变体）：纯线条无填充，用于紧凑展示 */
export const TrendChartLine: Story = {
  name: "Trend Chart - Line",
  render: () => (
    <div className="bg-card flex items-center gap-8 rounded-xl p-4">
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">Long (+2.5%)</span>
        <TrendChart data={trendDataUp} variant="line" width={240} height={71} />
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">Short (-1.3%)</span>
        <TrendChart
          data={trendDataDown}
          variant="line"
          strokeColor="#F6465D"
          width={240}
          height={71}
        />
      </div>
    </div>
  ),
};

/** 迷你趋势图：不同尺寸 */
export const TrendChartSizes: Story = {
  name: "Trend Chart - Sizes",
  render: () => (
    <div className="bg-card flex items-end gap-8 rounded-xl p-4">
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">Small (136x38)</span>
        <TrendChart data={trendDataUp} width={136} height={38} />
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">Medium (240x71)</span>
        <TrendChart data={trendDataUp} width={240} height={71} />
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">Large (360x160)</span>
        <TrendChart data={trendDataUp} width={360} height={160} />
      </div>
    </div>
  ),
};

// ---- Ring Chart ----

function CheckBadgeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M16 2C14.14 2 12.7 3.14 11.68 4.1C11.2 4.56 10.54 4.82 9.84 4.82C8.52 4.82 6.7 5.08 5.38 6.4C4.06 7.72 3.82 9.54 3.82 10.84C3.82 11.54 3.56 12.2 3.1 12.68C2.14 13.7 1 15.14 1 17C1 18.86 2.14 20.3 3.1 21.32C3.56 21.8 3.82 22.46 3.82 23.16C3.82 24.48 4.08 26.3 5.4 27.62C6.72 28.94 8.54 29.18 9.84 29.18C10.54 29.18 11.2 29.44 11.68 29.9C12.7 30.86 14.14 32 16 32C17.86 32 19.3 30.86 20.32 29.9C20.8 29.44 21.46 29.18 22.16 29.18C23.48 29.18 25.3 28.92 26.62 27.6C27.94 26.28 28.18 24.46 28.18 23.16C28.18 22.46 28.44 21.8 28.9 21.32C29.86 20.3 31 18.86 31 17C31 15.14 29.86 13.7 28.9 12.68C28.44 12.2 28.18 11.54 28.18 10.84C28.18 9.52 27.92 7.7 26.6 6.38C25.28 5.06 23.46 4.82 22.16 4.82C21.46 4.82 20.8 4.56 20.32 4.1C19.3 3.14 17.86 2 16 2ZM22.12 14.56C22.61 14.01 22.56 13.18 22.01 12.69C21.46 12.2 20.63 12.24 20.14 12.79L14.56 18.88L11.82 16.36C11.25 15.84 10.42 15.88 9.9 16.45C9.38 17.02 9.42 17.85 9.99 18.37L13.7 21.78C13.97 22.03 14.33 22.16 14.7 22.14C15.07 22.12 15.41 21.95 15.65 21.68L22.12 14.56Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** 环形进度图：Figma 参考样式（蓝色环 + 中心勋章图标） */
export const RingChartFigmaStyle: Story = {
  name: "Ring Chart - Figma Style",
  render: () => (
    <div className="bg-fill-2 flex items-center gap-10 rounded-xl p-6">
      {/* 已完成：满环 + 勋章 */}
      <div className="flex flex-col items-center gap-3">
        <span className="text-muted-foreground text-xs">Completed</span>
        <RingChart progress={1} size={158} strokeWidth={10} color="#94D7F4" trackColor="#2A2A2A">
          <CheckBadgeIcon className="size-8 text-[#94D7F4]" />
        </RingChart>
      </div>
      {/* 进行中：显示数值 */}
      <div className="flex flex-col items-center gap-3">
        <span className="text-muted-foreground text-xs">In Progress</span>
        <RingChart progress={0.65} size={158} strokeWidth={10} color="#94D7F4" trackColor="#2A2A2A">
          <span className="text-base font-bold text-[#94D7F4] tabular-nums">6,500</span>
        </RingChart>
      </div>
      {/* 低进度 */}
      <div className="flex flex-col items-center gap-3">
        <span className="text-muted-foreground text-xs">Low Progress</span>
        <RingChart progress={0.15} size={158} strokeWidth={10} color="#94D7F4" trackColor="#2A2A2A">
          <span className="text-base font-bold text-[#94D7F4] tabular-nums">1,500</span>
        </RingChart>
      </div>
    </div>
  ),
};

/** 环形进度图：展示单一进度指标 */
export const RingChartDemo: Story = {
  name: "Ring Chart",
  render: () => (
    <div className="bg-card flex items-center gap-8 rounded-xl p-4">
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">75%</span>
        <RingChart progress={0.75}>
          <span className="text-foreground text-sm font-medium">75%</span>
        </RingChart>
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">30%</span>
        <RingChart progress={0.3} color={CHART_COLORS.short}>
          <span className="text-foreground text-sm font-medium">30%</span>
        </RingChart>
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">100%</span>
        <RingChart progress={1}>
          <span className="text-foreground text-sm font-medium">100%</span>
        </RingChart>
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">0%</span>
        <RingChart progress={0}>
          <span className="text-foreground text-sm font-medium">0%</span>
        </RingChart>
      </div>
    </div>
  ),
};

/** 环形进度图：不同尺寸 */
export const RingChartSizes: Story = {
  name: "Ring Chart - Sizes",
  render: () => (
    <div className="bg-card flex items-end gap-8 rounded-xl p-4">
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">60px</span>
        <RingChart progress={0.6} size={60} strokeWidth={6}>
          <span className="text-foreground text-xs font-medium">60%</span>
        </RingChart>
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">120px</span>
        <RingChart progress={0.6}>
          <span className="text-foreground text-sm font-medium">60%</span>
        </RingChart>
      </div>
      <div className="flex flex-col items-center gap-2">
        <span className="text-muted-foreground text-xs">180px</span>
        <RingChart progress={0.6} size={180} strokeWidth={14}>
          <span className="text-foreground text-lg font-medium">60%</span>
        </RingChart>
      </div>
    </div>
  ),
};
