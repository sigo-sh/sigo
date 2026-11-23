import { act, createElement, useImperativeHandle, type ReactNode, type Ref } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LineTabs } from "./LineTabs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const scrollTo = vi.hoisted(() => vi.fn());

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: ({ children, ref, ...props }: { children: ReactNode; ref: Ref<unknown> }) => {
    useImperativeHandle(ref, () => ({ scrollTo }));
    return createElement("ScrollView", props, children);
  },
  Text: "Text",
  View: "View",
}));

// 指示条几何断言要读 shared value 被写进去的值 ⇒ `writable` 档。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock({
    sharedValue: "writable",
  }),
);

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function renderLineTabs(value: string, showBorder = true, size?: "sm" | "md" | "lg") {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <LineTabs
        options={[
          { value: "positions", label: "Positions" },
          { value: "orders", label: "Open orders" },
        ]}
        value={value}
        onChange={vi.fn()}
        testID="panel-tab"
        showBorder={showBorder}
        size={size}
      />,
    ),
  );
  return renderer;
}

function renderScrollableRail(value: string, gutter = false) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <LineTabs
        options={[
          { value: "trending", label: "Trending" },
          { value: "politics", label: "Politics" },
          { value: "sports", label: "Sports" },
        ]}
        value={value}
        onChange={vi.fn()}
        testID="rail"
        scrollable
        gutter={gutter}
      />,
    ),
  );
  return renderer;
}

/** 读 Animated.View 上 useAnimatedStyle 的求值结果（mock 把 worklet 存成 `read`）。 */
function animatedStyle(element: TestInstance): Record<string, unknown> {
  const style = element.props.style as { read?: () => object };
  expect(typeof style.read).toBe("function");
  return style.read?.() as Record<string, unknown>;
}

/** 模拟一遍布局：给每个 trigger 喂 onLayout，再给视口喂宽度。 */
function layout(
  container: TestInstance,
  triggers: Record<string, { x: number; width: number }>,
  viewportWidth?: number,
) {
  act(() => {
    for (const [testID, box] of Object.entries(triggers)) {
      findByTestId(container, testID).props.onLayout({ nativeEvent: { layout: box } });
    }
    if (viewportWidth !== undefined) {
      const scrollView = container.queryAll((element) => element.type === "ScrollView")[0];
      if (scrollView === undefined) throw new Error("Missing ScrollView");
      scrollView.props.onLayout({ nativeEvent: { layout: { width: viewportWidth } } });
    }
  });
}

beforeEach(() => {
  scrollTo.mockClear();
});

describe("LineTabs", () => {
  it("激活档与未激活档只在字重和颜色上不同", async () => {
    const renderer = renderLineTabs("positions");
    const selected = findByTestId(renderer.container, "panel-tab-checked-positions");
    const idle = findByTestId(renderer.container, "panel-tab-label-orders");

    expect(selected.props.className).toBe("text-body font-bold text-primary");
    expect(idle.props.className).toBe("text-body font-medium text-text-3");

    await act(async () => renderer.unmount());
  });

  it("尺寸档只换字号与横向间距，激活语义不变", async () => {
    const sm = renderLineTabs("positions", true, "sm");
    expect(findByTestId(sm.container, "panel-tab-checked-positions").props.className).toBe(
      "text-label font-extrabold text-primary",
    );
    await act(async () => sm.unmount());

    const lg = renderLineTabs("positions", true, "lg");
    expect(findByTestId(lg.container, "panel-tab-checked-positions").props.className).toBe(
      "text-title font-extrabold text-primary",
    );
    expect(findByTestId(lg.container, "panel-tab-label-orders").props.className).toBe(
      "text-title font-semibold text-text-3",
    );
    const triggerRow = lg.container.queryAll(
      (element) =>
        typeof element.props.className === "string" && element.props.className.includes("gap-6"),
    );
    expect(triggerRow).toHaveLength(1);
    await act(async () => lg.unmount());
  });

  it("只给激活档渲染指示条", async () => {
    const renderer = renderLineTabs("positions");

    expect(findByTestId(renderer.container, "panel-tab-indicator-positions")).toBeDefined();
    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "panel-tab-indicator-orders",
      ),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("无底边模式只移除容器底边，并把激活指示条收回容器内", async () => {
    const renderer = renderLineTabs("positions", false);
    const tablist = renderer.container.queryAll(
      (element) => element.props.accessibilityRole === "tablist",
    )[0];
    if (tablist === undefined) throw new Error("Missing tablist");

    expect(tablist.props.className).toBe("flex-row items-center");
    expect(findByTestId(renderer.container, "panel-tab-indicator-positions").props.className).toBe(
      "absolute bottom-0 left-0 h-[2px] bg-primary rounded-full",
    );
    expect(findByTestId(renderer.container, "panel-tab-checked-positions").props.className).toBe(
      "text-body font-bold text-primary",
    );
    expect(findByTestId(renderer.container, "panel-tab-label-orders").props.className).toBe(
      "text-body font-medium text-text-3",
    );

    await act(async () => renderer.unmount());
  });

  it("布局量到之前指示条不可见，首帧量到后就位而不从 x=0 扫过去", async () => {
    const renderer = renderLineTabs("orders");
    const indicator = findByTestId(renderer.container, "panel-tab-indicator-orders");
    expect(animatedStyle(indicator)).toEqual({
      opacity: 0,
      width: 0,
      transform: [{ translateX: 0 }],
    });

    layout(renderer.container, {
      "panel-tab-positions": { x: 0, width: 62 },
      "panel-tab-orders": { x: 82, width: 88 },
    });

    expect(animatedStyle(indicator)).toEqual({
      opacity: 1,
      width: 88,
      transform: [{ translateX: 82 }],
    });

    await act(async () => renderer.unmount());
  });

  it("外部 value 变化把指示条平移到该项的布局位置", async () => {
    const renderer = renderLineTabs("positions");
    layout(renderer.container, {
      "panel-tab-positions": { x: 0, width: 62 },
      "panel-tab-orders": { x: 82, width: 88 },
    });
    expect(
      animatedStyle(findByTestId(renderer.container, "panel-tab-indicator-positions")),
    ).toEqual({ opacity: 1, width: 62, transform: [{ translateX: 0 }] });

    act(() =>
      renderer.render(
        <LineTabs
          options={[
            { value: "positions", label: "Positions" },
            { value: "orders", label: "Open orders" },
          ]}
          value="orders"
          onChange={vi.fn()}
          testID="panel-tab"
        />,
      ),
    );

    expect(animatedStyle(findByTestId(renderer.container, "panel-tab-indicator-orders"))).toEqual({
      opacity: 1,
      width: 88,
      transform: [{ translateX: 82 }],
    });

    await act(async () => renderer.unmount());
  });

  it("scrollable 首帧就把屏外的选中项滚进视口", async () => {
    const renderer = renderScrollableRail("sports");
    layout(
      renderer.container,
      {
        "rail-trending": { x: 0, width: 60 },
        "rail-politics": { x: 80, width: 70 },
        "rail-sports": { x: 170, width: 55 },
      },
      200,
    );

    // 内容右缘 225、视口 200 ⇒ 最大可滚 25
    expect(scrollTo).toHaveBeenCalledWith({ x: 25, animated: true });

    await act(async () => renderer.unmount());
  });

  it("gutter：边距挂在滚动内容上，自动滚选把两侧边距算进内容宽", async () => {
    const renderer = renderScrollableRail("sports", true);
    const scrollView = renderer.container.queryAll((element) => element.type === "ScrollView")[0];
    expect(scrollView?.props.contentContainerStyle).toEqual({ paddingHorizontal: 16 });
    layout(
      renderer.container,
      {
        "rail-trending": { x: 0, width: 60 },
        "rail-politics": { x: 80, width: 70 },
        "rail-sports": { x: 170, width: 55 },
      },
      200,
    );

    // 内容宽 = 225 + 两侧各 16 = 257、视口 200 ⇒ 滚到 57 才露出末档右侧边距
    expect(scrollTo).toHaveBeenCalledWith({ x: 57, animated: true });
    await act(async () => renderer.unmount());
  });

  it("gutter（不横滚）：边距挂在带底边线的根行上，底边线仍贯穿全宽", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(<LineTabs options={["a", "b"]} value="a" onChange={vi.fn()} gutter />),
    );
    const [root] = renderer.container.queryAll(
      (element) => element.props.accessibilityRole === "tablist",
    );
    expect(String(root?.props.className)).toContain("border-b");
    expect(root?.props.style).toEqual({ paddingHorizontal: 16 });
    await act(async () => renderer.unmount());
  });

  it("scrollable 的选中项已完整可见时不滚动", async () => {
    const renderer = renderScrollableRail("trending");
    layout(
      renderer.container,
      {
        "rail-trending": { x: 0, width: 60 },
        "rail-politics": { x: 80, width: 70 },
        "rail-sports": { x: 170, width: 55 },
      },
      200,
    );

    expect(scrollTo).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});
