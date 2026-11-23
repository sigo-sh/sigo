import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { act, type ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { AggregatedMarketFundingRate, MarketFundingRange } from "@sigla/perps";

import { themePalettes } from "../../../../platform/theme/palette";
import { useMobileThemeStore } from "../../../../platform/theme/themeState";
import { FundingRateChart } from "./FundingRateChart";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type GestureCallback = (event: { readonly x: number }) => void;
/** 替身把 `useAnimatedProps` / `useAnimatedStyle` 的 worklet 原样存下，断言时**按需求值**。 */
interface AnimatedRead<T> {
  readonly read: () => T;
}

const gestureMocks = vi.hoisted(() => ({
  start: undefined as GestureCallback | undefined,
  update: undefined as GestureCallback | undefined,
  finalize: undefined as (() => void) | undefined,
}));

vi.mock("../../../../ui", async () => ({
  ...(await vi.importActual("../../../../ui/primitives/area-curve/areaCurveMath")),
  ...(await vi.importActual("../../../../ui/primitives/chart-scrub-layer/useChartScrubGesture")),
  ...(await vi.importActual("../../../../ui/primitives/chart-scrub-layer/ChartScrubLayer")),
  ...(await vi.importActual("../../../../ui/primitives/chart-scrub-layer/chartScrubMath")),
}));
vi.mock("react-native", () => ({
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("react-native-svg", () => ({
  Circle: "Circle",
  Line: "Line",
  Path: "Path",
  Polyline: "Polyline",
  default: "Svg",
}));
// RNGH / reanimated 真身在 vitest 下 import 期即炸（未编译源码），故给最小替身。
//
// 🔴 断言**不能**靠「写完索引再重渲一次」来观察：读数组件的 props 逐帧不变，React Compiler 会正确地
// 跳过它们的重渲——这恰恰是本票要的（读数靠 UI 线程直写 prop，不靠 React 重渲）。所以替身留住 worklet
// 本身，断言时再求值，等价于 UI 线程每帧做的那一次读。
vi.mock("react-native-gesture-handler", () => {
  const pan = {
    activeOffsetX: () => pan,
    failOffsetY: () => pan,
    onStart(callback: GestureCallback) {
      gestureMocks.start = callback;
      return pan;
    },
    onUpdate(callback: GestureCallback) {
      gestureMocks.update = callback;
      return pan;
    },
    onFinalize(callback: () => void) {
      gestureMocks.finalize = callback;
      return pan;
    },
  };
  return {
    Gesture: { Pan: () => pan },
    GestureDetector: ({ children }: { readonly children: ReactNode }) => children,
  };
});
// SVG 图表按渲染树节点名取件 ⇒ `rename` 档（直通档会让断言找不到节点）。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../../__mocks__/reanimatedMock")).createReanimatedMock({
    sharedValue: "frozen",
    animatedComponent: "rename",
  }),
);

const colors = themePalettes[useMobileThemeStore.getState().resolved];
const i18n = setupI18n({ locale: "en", messages: { en: {} } });
function expectedTime(time: number, locale: string, range: MarketFundingRange) {
  return new Intl.DateTimeFormat(`${locale}-u-ca-gregory-hc-h23`, {
    month: "short",
    day: "numeric",
    ...(range === "1d" ? {} : { hour: "2-digit", minute: "2-digit" }),
  }).format(time);
}
/** iPhone 17 宽；测试环境不派发布局事件，手动喂。 */
const WIDTH = 393;

/** 费率正 → 负 → 正；累计全程为正 ⇒ 同一索引上两条序列必须各判各的符号。 */
const rows: ReadonlyArray<AggregatedMarketFundingRate> = [
  {
    time: Date.UTC(2026, 8, 1, 0),
    fundingRate: new BigNumber("0.0001"),
    cumulativeFundingRate: new BigNumber("0.0001"),
  },
  {
    time: Date.UTC(2026, 8, 1, 8),
    fundingRate: new BigNumber("-0.00005"),
    cumulativeFundingRate: new BigNumber("0.00005"),
  },
  {
    time: Date.UTC(2026, 8, 1, 16),
    fundingRate: new BigNumber("0.0002"),
    cumulativeFundingRate: new BigNumber("0.00025"),
  },
];

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

/** 某个读数此刻会写下去的文案与色（= UI 线程这一帧读到的值）。 */
function readout(container: TestInstance, testID: string): { text: string; color: unknown } {
  const node = getByTestId(container, testID);
  const props = node.props.animatedProps as AnimatedRead<{ readonly text: string }>;
  const style = node.props.style as [unknown, AnimatedRead<{ readonly color: string }>];
  return { text: props.read().text, color: style[1].read().color };
}

/** 十字线 / 交点此刻的 geometry props。 */
function scrubGeometry(container: TestInstance, seriesTestID: string) {
  const series = getByTestId(container, seriesTestID);
  const line = series.queryAll((element) => element.type === "AnimatedLine")[0];
  const circle = series.queryAll((element) => element.type === "AnimatedCircle")[0];
  const lineProps = line?.props.animatedProps as AnimatedRead<{ opacity: number; x1: number }>;
  const circleProps = circle?.props.animatedProps as AnimatedRead<{
    opacity: number;
    cx: number;
    cy: number;
  }>;
  return { line: lineProps.read(), circle: circleProps.read() };
}

async function renderChart(range: MarketFundingRange = "8h") {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  await act(async () =>
    renderer.render(
      <I18nProvider i18n={i18n}>
        <FundingRateChart rows={rows} range={range} />
      </I18nProvider>,
    ),
  );
  await act(async () => {
    getByTestId(renderer.container, "funding-history-chart").props.onLayout({
      nativeEvent: { layout: { width: WIDTH, height: 240 } },
    });
  });
  return renderer;
}

describe("FundingRateChart scrub 读数（SIGLA-635）", () => {
  it.each(["en-US", "zh-CN", "th-TH"])("%s 三档的端点和 scrub 共享短日期口径", async (locale) => {
    i18n.load(locale, {});
    i18n.activate(locale);
    try {
      for (const range of ["1h", "8h", "1d"] as const) {
        const renderer = await renderChart(range);
        try {
          expect(getByTestId(renderer.container, "funding-time-start").props.children).toBe(
            expectedTime(rows[0]?.time ?? 0, locale, range),
          );
          expect(getByTestId(renderer.container, "funding-time-end").props.children).toBe(
            expectedTime(rows[2]?.time ?? 0, locale, range),
          );
          await act(async () => gestureMocks.start?.({ x: WIDTH / 2 }));
          const timestamp = getByTestId(renderer.container, "funding-scrub-time-text").props
            .animatedProps as AnimatedRead<{ readonly text: string }>;
          expect(timestamp.read().text).toBe(expectedTime(rows[1]?.time ?? 0, locale, range));
        } finally {
          await act(async () => renderer.unmount());
        }
      }
    } finally {
      i18n.activate("en");
    }
  });

  it("en-US 的真实 scrub 时间为 24 小时时分，不带 AM/PM", async () => {
    i18n.load("en-US", {});
    i18n.activate("en-US");
    const renderer = await renderChart();
    try {
      await act(async () => gestureMocks.start?.({ x: WIDTH / 2 }));
      const timestamp = getByTestId(renderer.container, "funding-scrub-time-text").props
        .animatedProps as AnimatedRead<{ readonly text: string }>;
      expect(timestamp.read().text).not.toMatch(/AM|PM/);
    } finally {
      await act(async () => renderer.unmount());
      i18n.activate("en");
    }
  });

  it("拖到某个采样点时，两条序列各读自己在该点的值与符号色", async () => {
    const renderer = await renderChart();

    // 未 scrub：两条读数都回落到末值（末值费率与累计均为正 ⇒ 均涨色）。
    expect(readout(renderer.container, "funding-rate-readout")).toEqual({
      text: "0.0200%",
      color: colors.long,
    });
    expect(readout(renderer.container, "cumulative-funding-rate-readout")).toEqual({
      text: "0.0250%",
      color: colors.long,
    });

    // 中点（x = 宽的一半）= 索引 1：费率为负（跌色），累计仍为正（涨色）。
    await act(async () => gestureMocks.start?.({ x: WIDTH / 2 }));
    expect(readout(renderer.container, "funding-rate-readout")).toEqual({
      text: "-0.0050%",
      color: colors.short,
    });
    expect(readout(renderer.container, "cumulative-funding-rate-readout")).toEqual({
      text: "0.0050%",
      color: colors.long,
    });

    // 拖回最左 = 索引 0。
    await act(async () => gestureMocks.update?.({ x: 0 }));
    expect(readout(renderer.container, "funding-rate-readout").text).toBe("0.0100%");
    expect(readout(renderer.container, "cumulative-funding-rate-readout").text).toBe("0.0100%");

    // 松手回落末值，色也跟着回落。
    await act(async () => gestureMocks.finalize?.());
    expect(readout(renderer.container, "funding-rate-readout")).toEqual({
      text: "0.0200%",
      color: colors.long,
    });
    await act(async () => renderer.unmount());
  });

  it("十字线两图同 x、交点各贴各的线；未 scrub 时整套 scrub 件不出现", async () => {
    const renderer = await renderChart();

    const idle = scrubGeometry(renderer.container, "funding-rate-series");
    expect(idle.line.opacity).toBe(0);
    expect(idle.circle.opacity).toBe(0);
    const timestamp = getByTestId(renderer.container, "funding-scrub-time").props
      .style[1] as AnimatedRead<{ readonly opacity: number }>;
    expect(timestamp.read().opacity).toBe(0);

    await act(async () => gestureMocks.start?.({ x: WIDTH / 2 }));
    const funding = scrubGeometry(renderer.container, "funding-rate-series");
    const cumulative = scrubGeometry(renderer.container, "cumulative-funding-rate-series");
    // 同一索引 ⇒ 两图十字线与交点的 x 必须逐字相等（两图各量各的宽时这条就会漂）。
    expect(funding.line.x1).toBe(WIDTH / 2);
    expect(cumulative.line.x1).toBe(funding.line.x1);
    expect(cumulative.circle.cx).toBe(funding.circle.cx);
    // 费率在该点在零轴下方、累计在零轴上方 ⇒ 两个交点不可能同 y。
    expect(funding.circle.cy).not.toBe(cumulative.circle.cy);
    expect(timestamp.read().opacity).toBe(1);

    const timeText = getByTestId(renderer.container, "funding-scrub-time-text").props
      .animatedProps as AnimatedRead<{ readonly text: string }>;
    expect(timeText.read().text).toBe(expectedTime(rows[1]?.time ?? 0, "en", "8h"));
    await act(async () => renderer.unmount());
  });

  it("读数不进无障碍焦点，末值改由行级 label 补给读屏", async () => {
    const renderer = await renderChart();

    // 读数本体是 UI 线程直写 `text` 的只读 TextInput，读屏取不到它的值。
    expect(getByTestId(renderer.container, "funding-rate-readout").props.accessible).toBe(false);
    const labels = renderer.container
      .queryAll((element) => typeof element.props.accessibilityLabel === "string")
      .map((element) => String(element.props.accessibilityLabel));
    expect(labels).toContain("Funding rate 0.0200%");
    expect(labels).toContain("Cumulative Funding Rate 0.0250%");
    await act(async () => renderer.unmount());
  });

  it("手指拖出图外读端点，不是「没有读数」", async () => {
    const renderer = await renderChart();

    await act(async () => gestureMocks.start?.({ x: WIDTH + 600 }));
    expect(readout(renderer.container, "funding-rate-readout").text).toBe("0.0200%");
    await act(async () => gestureMocks.update?.({ x: -50 }));
    expect(readout(renderer.container, "funding-rate-readout").text).toBe("0.0100%");
    await act(async () => renderer.unmount());
  });
});

describe("scrub 路径零 runOnJS（SIGLA-635）", () => {
  // 读数要全程跟在 UI 线程上（ADR-0120 决策 2）：采样路径上但凡出现一次 `runOnJS`，每帧就要跳一次
  // JS 线程。上面的断言跑在替身上、抓不到这条 ⇒ 退到源码断言（同 SIGLA-678 的源序守卫思路）。
  const codeOnly = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  // 文件名不写死：本屏日后再加 scrub 件时自动进守卫，不会「新文件静默不设防」。
  const scrubFiles = readdirSync(import.meta.dirname).filter(
    (file) => /Scrub|FundingRateChart\./.test(file) && !file.includes(".test."),
  );

  it("守卫覆盖本面全部 scrub 源文件", () => {
    // 共享件（十字线 / 交点 / 时间戳 / 只读文字 / 手势 hook）SIGLA-682 已搬去 `src/ui/`，由那边的
    // `chartScrubLayer.test.ts` 罩；本面只剩色随符号的读数与图本体。
    expect(scrubFiles).toContain("FundingScrubLayer.tsx");
    expect(scrubFiles).toContain("FundingRateChart.tsx");
    expect(scrubFiles).toContain("fundingScrubReadings.ts");
  });

  it.each(scrubFiles)("%s 不含 runOnJS", (file) => {
    const source = readFileSync(resolve(import.meta.dirname, `./${file}`), "utf8");
    expect(codeOnly(source)).not.toMatch(/runOnJS/);
  });
});
