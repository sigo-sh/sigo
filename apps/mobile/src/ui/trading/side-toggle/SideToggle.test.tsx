import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { SideToggle } from "./SideToggle";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));

vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);

const hapticMocks = vi.hoisted(() => ({ hapticSelection: vi.fn() }));

vi.mock("../../../platform/haptics/haptics", () => hapticMocks);

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

/** 滑动 pill 无 testID（纯装饰，`pointerEvents="none"`），靠这个 prop 唯一定位。 */
function findPill(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.props.pointerEvents === "none");
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error("Missing sliding pill");
  return match;
}

/** pill 只在选中项测过 layout 后才挂载（`onLayout` 驱动），测试里手动喂一帧几何。 */
function measureOption(container: TestInstance, testID: string, x: number, width: number) {
  const option = findByTestId(container, testID);
  act(() => option.props.onLayout({ nativeEvent: { layout: { x, y: 0, width, height: 32 } } }));
}

function render(side: "buy" | "sell", onChange = vi.fn(), disabled = false) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <SideToggle
        side={side}
        onChange={onChange}
        disabled={disabled}
        buyLabel="Buy / Long"
        sellLabel="Sell / Short"
        buyTestID="order-side-buy"
        sellTestID="order-side-sell"
      />,
    ),
  );
  return { renderer, onChange };
}

describe("SideToggle", () => {
  it("两个方向是同一单选组下的 radio，选中态跟随注入值", async () => {
    const { renderer } = render("sell");

    expect(
      renderer.container.queryAll((element) => element.props.accessibilityRole === "radiogroup"),
    ).toHaveLength(1);
    expect(findByTestId(renderer.container, "order-side-sell").props.accessibilityState).toEqual({
      selected: true,
      disabled: false,
    });
    expect(findByTestId(renderer.container, "order-side-buy").props.accessibilityState).toEqual({
      selected: false,
      disabled: false,
    });

    await act(async () => renderer.unmount());
  });

  it("选中态带涨跌语义色——滑动 pill 买绿卖红，按钮自身不着色", async () => {
    const { renderer: buySelected } = render("buy");
    measureOption(buySelected.container, "order-side-buy", 0, 100);
    expect(findPill(buySelected.container).props.className).toContain("bg-long");
    expect(findByTestId(buySelected.container, "order-side-buy").props.className).not.toContain(
      "bg-long",
    );
    await act(async () => buySelected.unmount());

    const { renderer: sellSelected } = render("sell");
    measureOption(sellSelected.container, "order-side-sell", 100, 100);
    expect(findPill(sellSelected.container).props.className).toContain("bg-short");
    expect(findByTestId(sellSelected.container, "order-side-sell").props.className).not.toContain(
      "bg-short",
    );
    await act(async () => sellSelected.unmount());
  });

  it("disabled 时两侧都按不动（提交在途不许改方向）", async () => {
    const { renderer, onChange } = render("buy", vi.fn(), true);

    for (const testID of ["order-side-buy", "order-side-sell"]) {
      const option = findByTestId(renderer.container, testID);
      expect(option.props.disabled).toBe(true);
      expect(option.props.accessibilityState).toMatchObject({ disabled: true });
    }
    expect(onChange).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });

  it("按下任一方向都回调该方向（含按下已选中项）", async () => {
    const { renderer, onChange } = render("buy");

    await act(async () => findByTestId(renderer.container, "order-side-sell").props.onPress());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("sell");

    onChange.mockReset();
    await act(async () => findByTestId(renderer.container, "order-side-buy").props.onPress());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("buy");

    await act(async () => renderer.unmount());
  });

  it("换方向才震，点已选中那侧不震（SIGLA-641）", async () => {
    hapticMocks.hapticSelection.mockClear();
    const { renderer } = render("buy");

    await act(async () => findByTestId(renderer.container, "order-side-buy").props.onPress());
    expect(hapticMocks.hapticSelection).not.toHaveBeenCalled();

    await act(async () => findByTestId(renderer.container, "order-side-sell").props.onPress());
    expect(hapticMocks.hapticSelection).toHaveBeenCalledExactlyOnceWith("toggleOff");

    await act(async () => renderer.unmount());
  });
});
