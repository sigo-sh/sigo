// SIGLA-545：OHLC 读数行——四格价格走 PerpMarket 展示口径、C 按该 bar 涨跌统一染色、
// 右端独立 Vol 格（base 资产量）、无 bar 时四格印 `—` 不崩。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";
import type { Candle } from "@sigla/shared-kernel";

import { perpChartMarketView } from "../../chartMarket";
import { ChartOhlcReadout } from "./ChartOhlcReadout";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// tone → 色单门与 SignedText 是纯模块，取真身（同 skeletonSlotKeys 先例）；ui 入口本身会拖进整棵原生依赖
vi.mock("../../../../../ui", async () => ({
  ...(await vi.importActual<typeof import("../../../../../ui/foundation/toneClass")>(
    "../../../../../ui/foundation/toneClass",
  )),
  ...(await vi.importActual<typeof import("../../../../../ui/trading/signed-text/SignedText")>(
    "../../../../../ui/trading/signed-text/SignedText",
  )),
}));
vi.mock("react-native", () => ({ Text: "Text", View: "View" }));
// macro 编译后落在 `@lingui/react` 的 `_()` 上，两处都要挡。
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (descriptor: { message: string }) => descriptor.message }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));

const ETH = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

function candle(fields: Partial<Candle>): Candle {
  return {
    t: 1_700_000_000_000,
    T: 1_700_000_899_999,
    s: "ETH",
    i: "15m",
    o: "2500.1",
    c: "2512.4",
    h: "2519.9",
    l: "2498.2",
    v: "1290000",
    n: 42,
    ...fields,
  };
}

function paint(bar: Candle | undefined): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => {
    renderer.render(<ChartOhlcReadout market={perpChartMarketView(ETH)} candle={bar} />);
  });
  return renderer.container;
}

function textOf(container: TestInstance, testID: string): string {
  const matches = container.queryAll((element) => element.props.testID === testID);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match.children.join("");
}

function classOf(container: TestInstance, testID: string): string {
  const matches = container.queryAll((element) => element.props.testID === testID);
  return String(matches[0]?.props.className ?? "");
}

describe("ChartOhlcReadout", () => {
  it("四格价格按 PerpMarket 展示口径（千分位 + HL 价格规则）", () => {
    const container = paint(candle({}));

    expect(textOf(container, "chart-ohlc-o")).toBe("2,500.1");
    expect(textOf(container, "chart-ohlc-h")).toBe("2,519.9");
    expect(textOf(container, "chart-ohlc-l")).toBe("2,498.2");
    expect(textOf(container, "chart-ohlc-c")).toBe("2,512.4");
  });

  it("四格共用同一份展示精度：整数价补零，不出现 105 挨着 104.4 的参差", () => {
    const container = paint(candle({ o: "104.83", h: "105", l: "104.4", c: "104.54" }));

    expect(textOf(container, "chart-ohlc-o")).toBe("104.83");
    expect(textOf(container, "chart-ohlc-h")).toBe("105.00");
    expect(textOf(container, "chart-ohlc-l")).toBe("104.40");
    expect(textOf(container, "chart-ohlc-c")).toBe("104.54");
  });

  it("c >= o 时四格走涨色，c < o 时走跌色", () => {
    const up = paint(candle({ o: "2500", c: "2512" }));
    expect(classOf(up, "chart-ohlc-c")).toContain("text-long");
    expect(classOf(up, "chart-ohlc-o")).toContain("text-long");

    const down = paint(candle({ o: "2512", c: "2500" }));
    expect(classOf(down, "chart-ohlc-c")).toContain("text-short");

    // 平盘（c === o）按设计稿的 `c >= o` 归涨色。
    const flat = paint(candle({ o: "2500", c: "2500" }));
    expect(classOf(flat, "chart-ohlc-c")).toContain("text-long");
  });

  it("Vol 独立一格并右推到行尾（base 资产量，千位以上走紧凑阶梯）", () => {
    const container = paint(candle({ v: "1290000" }));

    expect(textOf(container, "chart-ohlc-volume")).toBe("1.29M");
    // 千位以下不按 szDecimals 补零（ETH szDecimals=4 时 `12` 不能印成 `12.0000`）。
    expect(textOf(paint(candle({ v: "12" })), "chart-ohlc-volume")).toBe("12");
    const volumeCell = container.queryAll(
      (element) => element.props.testID === "chart-ohlc-volume",
    )[0];
    expect(String(volumeCell?.parent?.props.className)).toContain("ml-auto");
  });

  it("无 bar（未就绪 / 零 bar）四格印 —，且不染涨跌色", () => {
    const container = paint(undefined);

    expect(textOf(container, "chart-ohlc-o")).toBe("—");
    expect(textOf(container, "chart-ohlc-volume")).toBe("—");
    expect(classOf(container, "chart-ohlc-c")).not.toContain("text-long");
    expect(classOf(container, "chart-ohlc-c")).not.toContain("text-short");
  });
});
