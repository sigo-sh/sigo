// SIGLA-597：chart 屏按 Trade tab 同一个 tradeTarget store 分流——现货市场进现货面，
// 不再一律落 perps（否则现货 header 的 K 线键点了没数据）。
import { act, createElement } from "react";
import { createRoot } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChartScreen } from "./ChartScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ kind: vi.fn() }));

vi.mock("react-native", () => ({ View: "View" }));

vi.mock("../../../platform/market-picker/tradeTarget", () => ({
  useTradeTargetKind: () => mocks.kind(),
}));
vi.mock("./ChartPresentation", () => ({ PUSH_PRESENTATION: { kind: "push" } }));
vi.mock("./PerpsChartSurface", () => ({
  PerpsChartSurface: () => createElement("View", { testID: "chart-surface-perps" }),
}));
vi.mock("./SpotChartSurface", () => ({
  SpotChartSurface: () => createElement("View", { testID: "chart-surface-spot" }),
}));

function renderWithKind(kind: "perp" | "spot"): boolean[] {
  mocks.kind.mockReturnValue(kind);
  const renderer = createRoot();
  act(() => renderer.render(<ChartScreen />));
  const found = ["chart-surface-perps", "chart-surface-spot"].map(
    (testID) =>
      renderer.container.queryAll((element) => element.props.testID === testID).length === 1,
  );
  act(() => renderer.unmount());
  return found;
}

describe("ChartScreen", () => {
  beforeEach(() => mocks.kind.mockReset());

  it("perps 目标进 perps 面", () => {
    expect(renderWithKind("perp")).toEqual([true, false]);
  });

  it("spot 目标进 spot 面", () => {
    expect(renderWithKind("spot")).toEqual([false, true]);
  });
});
