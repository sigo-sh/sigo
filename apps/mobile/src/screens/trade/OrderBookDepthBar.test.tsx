import { act } from "react";
import BigNumber from "bignumber.js";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

// 断言对着 dark 档（store 未 hydrate 时 resolved 即 dark）——期望值不该自己再抄一份 hex。
import { darkPalette as colors } from "../../platform/theme/palette";
import { OrderBookDepthBar } from "./OrderBookDepthBar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ View: "View" }));

function renderDepthBar({
  maxTotal,
  side,
  total,
}: {
  readonly maxTotal: string;
  readonly side: "bid" | "ask";
  readonly total: string;
}) {
  const renderer = createRoot({ textComponentTypes: [] });
  act(() =>
    renderer.render(
      <OrderBookDepthBar
        maxTotal={new BigNumber(maxTotal)}
        side={side}
        testID="depth-bar"
        total={new BigNumber(total)}
      />,
    ),
  );
  return renderer;
}

function getDepthBar(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === "depth-bar");
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error("Missing depth bar");
  return match;
}

describe("OrderBookDepthBar", () => {
  it.each([
    { side: "ask", total: "0", maxTotal: "10", width: "0%", color: colors.shortWash },
    { side: "bid", total: "5", maxTotal: "10", width: "50%", color: colors.longWash },
    { side: "ask", total: "10", maxTotal: "10", width: "100%", color: colors.shortWash },
  ] as const)("$side 深度 $width 时右锚向左增长", async (fixture) => {
    const renderer = renderDepthBar(fixture);
    const bar = getDepthBar(renderer.container);

    expect(bar.props.className).toContain("right-0");
    expect(bar.props.className).not.toContain("left-0");
    expect(bar.props.style).toEqual({ width: fixture.width, backgroundColor: fixture.color });
    expect(Number.isFinite(Number.parseFloat(bar.props.style.width))).toBe(true);

    await act(async () => renderer.unmount());
  });

  it.each([
    { total: "5", maxTotal: "0", width: "0%" },
    { total: "-1", maxTotal: "10", width: "0%" },
    { total: "11", maxTotal: "10", width: "100%" },
    { total: "NaN", maxTotal: "10", width: "0%" },
  ])("异常边界 $total/$maxTotal clamp 为有限 $width", async (fixture) => {
    const renderer = renderDepthBar({ ...fixture, side: "bid" });
    const bar = getDepthBar(renderer.container);

    expect(bar.props.style.width).toBe(fixture.width);
    expect(Number.isFinite(Number.parseFloat(bar.props.style.width))).toBe(true);

    await act(async () => renderer.unmount());
  });

  it("是非交互、无障碍树隐藏的背景层", async () => {
    const renderer = renderDepthBar({ side: "bid", total: "1", maxTotal: "2" });
    const bar = getDepthBar(renderer.container);

    expect(bar.props).toMatchObject({
      accessible: false,
      importantForAccessibility: "no-hide-descendants",
      pointerEvents: "none",
    });

    await act(async () => renderer.unmount());
  });
});
