// 横滑 tab 的接线证据（SIGLA-604）：点击与横滑两向切换共用一条位移，指示条与 pager 高度
// 都只读 `onPageScroll` 喂出来的那一个分数 tab 位。手感（跟手连续性 / 回弹 / 纵滑不误触发）
// 要真机才判得了，归 SIGLA-628。
import { act, createElement, useImperativeHandle, useState, type ReactNode, type Ref } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SwipeTabs, type SwipeTabSpec } from "./SwipeTabs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const setPage = vi.hoisted(() => vi.fn());

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));

vi.mock("react-native-pager-view", () => {
  const PagerViewMock = ({
    children,
    ref,
    ...props
  }: {
    children: ReactNode;
    ref: Ref<unknown>;
  }) => {
    useImperativeHandle(ref, () => ({ setPage, setPageWithoutAnimation: setPage }));
    return createElement("PagerView", props, children);
  };
  return { default: PagerViewMock };
});

// 指示条位移与 pager 高度都从同一个 shared value 读，用例要断言写进去的值 ⇒ `writable` 档。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock({
    sharedValue: "writable",
  }),
);

type Tab = "positions" | "orders" | "funding";

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function queryAllByTestId(container: TestInstance, testID: string): TestInstance[] {
  return container.queryAll((element) => element.props.testID === testID);
}

/**
 * 读 Animated.View 上 useAnimatedStyle 的求值结果（mock 把 worklet 存成 `read`）。
 * 静态样式与动画样式并排成数组时（裁剪窗）按书写顺序合并，与 RN 的语义一致。
 */
function animatedStyle(element: TestInstance): Record<string, unknown> {
  const style = element.props.style as
    { read?: () => object } | ReadonlyArray<Record<string, unknown> | { read?: () => object }>;
  const layers = Array.isArray(style) ? style : [style];
  const read = layers.find((layer): layer is { read: () => object } => "read" in layer);
  expect(typeof read?.read).toBe("function");
  return Object.assign(
    {},
    ...layers.map((layer) => ("read" in layer ? layer.read?.() : layer)),
  ) as Record<string, unknown>;
}

const onChange = vi.fn();

/** 受控壳：value 由外部 state 持有，与三个调用点的接法一致。 */
function Harness({ tabs }: { readonly tabs: readonly SwipeTabSpec<Tab>[] }) {
  const [value, setValue] = useState<Tab>("positions");
  return (
    <SwipeTabs
      testID="panel-tab"
      tabs={tabs}
      value={value}
      onChange={(next) => {
        onChange(next);
        setValue(next);
      }}
    />
  );
}

const TABS: readonly SwipeTabSpec<Tab>[] = [
  { value: "positions", label: "Positions", render: () => null },
  { value: "orders", label: "Open orders", render: () => null },
];

function renderTabs(tabs: readonly SwipeTabSpec<Tab>[] = TABS) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<Harness tabs={tabs} />));
  return renderer;
}

/** 给两个 trigger 喂 onLayout，指示条才有布局表可读。 */
function layoutTriggers(container: TestInstance) {
  act(() => {
    findByTestId(container, "panel-tab-positions").props.onLayout({
      nativeEvent: { layout: { x: 0, width: 62 } },
    });
    findByTestId(container, "panel-tab-orders").props.onLayout({
      nativeEvent: { layout: { x: 82, width: 88 } },
    });
  });
}

/** 外层裁剪窗：包着 pager 的那只 AnimatedView（另一只 AnimatedView 是 LineTabs 的指示条）。 */
function pagerClip(container: TestInstance): TestInstance {
  const clip = container.queryAll(
    (element) =>
      element.type === "AnimatedView" &&
      element.queryAll((child) => child.type === "PagerView").length > 0,
  )[0];
  if (clip === undefined) throw new Error("Missing pager clip");
  return clip;
}

/**
 * 里层 pager 盒：**直接**装着 PagerView 的那只普通 View。
 * 与 `pagerClip` 的不对称是刻意的：裁剪窗只要求 PagerView 在子树里（中间正是隔着这只盒），
 * 盒则要求 PagerView 是亲儿子——否则「两层之间再塞一层」这种退化写法测不出来。
 */
function pagerBox(container: TestInstance): TestInstance {
  const box = container.queryAll(
    (element) =>
      element.type === "View" &&
      element.children.some((child) => typeof child !== "string" && child.type === "PagerView"),
  )[0];
  if (box === undefined) throw new Error("Missing pager box");
  return box;
}

/** 两页各喂一次实测高（矮页 300 / 高页 500）。 */
function measurePages(container: TestInstance) {
  act(() => {
    findByTestId(container, "panel-tab-page-positions").props.onLayout({
      nativeEvent: { layout: { height: 300 } },
    });
    findByTestId(container, "panel-tab-page-orders").props.onLayout({
      nativeEvent: { layout: { height: 500 } },
    });
  });
}

/** 喂一帧 pager 滚动（reanimated 的事件负载是扁平的，没有 nativeEvent 包装）。 */
function scrollTo(container: TestInstance, position: number, offset: number) {
  act(() =>
    findByTestId(container, "panel-tab-pager").props.onPageScroll({
      eventName: "onPageScroll",
      position,
      offset,
    }),
  );
}

beforeEach(() => {
  setPage.mockClear();
  onChange.mockClear();
});

describe("SwipeTabs 点击切换", () => {
  it("点击 tab 回调外部并把 pager 挪到该页", async () => {
    const renderer = renderTabs();

    act(() => findByTestId(renderer.container, "panel-tab-orders").props.onPress());

    expect(onChange).toHaveBeenCalledExactlyOnceWith("orders");
    expect(setPage).toHaveBeenCalledExactlyOnceWith(1);

    await act(async () => renderer.unmount());
  });

  it("点击当前 tab 不重复发 setPage", async () => {
    const renderer = renderTabs();

    act(() => findByTestId(renderer.container, "panel-tab-positions").props.onPress());

    expect(setPage).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});

describe("SwipeTabs 横滑切换", () => {
  it("onPageSelected 回写 value，且不再把 pager 命令回灌成环", async () => {
    const renderer = renderTabs();

    act(() =>
      findByTestId(renderer.container, "panel-tab-pager").props.onPageSelected({
        nativeEvent: { position: 1 },
      }),
    );

    expect(onChange).toHaveBeenCalledExactlyOnceWith("orders");
    // 横滑是 pager 自己走到的：回写 value 后不该再发一次 setPage。
    expect(setPage).not.toHaveBeenCalled();
    expect(findByTestId(renderer.container, "panel-tab-checked-orders")).toBeDefined();

    await act(async () => renderer.unmount());
  });

  it("滑回原页（onPageSelected 报回当前页）不再多回调一次", async () => {
    const renderer = renderTabs();

    act(() =>
      findByTestId(renderer.container, "panel-tab-pager").props.onPageSelected({
        nativeEvent: { position: 0 },
      }),
    );

    expect(onChange).not.toHaveBeenCalled();

    await act(async () => renderer.unmount());
  });
});

describe("SwipeTabs 指示条与 pager 高度共用同一个分数 tab 位", () => {
  it("横滑到一半，指示条停在两个 tab 之间", async () => {
    const renderer = renderTabs();
    layoutTriggers(renderer.container);
    const indicator = findByTestId(renderer.container, "panel-tab-indicator-positions");

    expect(animatedStyle(indicator)).toEqual({
      opacity: 1,
      width: 62,
      transform: [{ translateX: 0 }],
    });

    scrollTo(renderer.container, 0, 0.5);

    expect(animatedStyle(indicator)).toEqual({
      opacity: 1,
      width: 75,
      transform: [{ translateX: 41 }],
    });

    await act(async () => renderer.unmount());
  });

  it("裁剪窗高度读同一个位，横滑中途在两页实测高之间插值", async () => {
    const renderer = renderTabs();
    measurePages(renderer.container);
    const clip = pagerClip(renderer.container);

    expect(animatedStyle(clip)).toEqual({ overflow: "hidden", height: 300 });

    scrollTo(renderer.container, 0, 0.5);

    expect(animatedStyle(clip)).toEqual({ overflow: "hidden", height: 400 });

    await act(async () => renderer.unmount());
  });
});

describe("SwipeTabs 的 pager 盒在横滑期间恒高（SIGLA-686）", () => {
  it("盒高是最高那页的实测高，且是普通布局值——不跟着分数 tab 位每帧变", async () => {
    const renderer = renderTabs();
    measurePages(renderer.container);

    // 盒高恒等于最高那页：插值只发生在外面的裁剪窗上。
    expect(pagerBox(renderer.container).props.style).toEqual({ height: 500 });

    scrollTo(renderer.container, 0, 0.5);

    // 横滑到一半，裁剪窗已经插到 400，盒还是 500 —— pager 的 frame 全程没动。
    expect(animatedStyle(pagerClip(renderer.container))).toEqual({
      overflow: "hidden",
      height: 400,
    });
    expect(pagerBox(renderer.container).props.style).toEqual({ height: 500 });

    await act(async () => renderer.unmount());
  });

  it("pager 装在盒里而不是直接装在裁剪窗里——两层合并回去就是横滑不切页", async () => {
    const renderer = renderTabs();

    const clipChildren = pagerClip(renderer.container).children;
    expect(clipChildren).toHaveLength(1);
    const [box] = clipChildren;
    expect(typeof box !== "string" && box.type).toBe("View");

    await act(async () => renderer.unmount());
  });
});

describe("SwipeTabs 页挂载窗口", () => {
  it("隔着一页以上的面不挂内容，滑得到的邻页始终在场", async () => {
    const renderer = renderTabs([
      ...TABS,
      { value: "funding", label: "Funding", render: () => null },
    ]);

    expect(queryAllByTestId(renderer.container, "panel-tab-page-positions")).toHaveLength(1);
    expect(queryAllByTestId(renderer.container, "panel-tab-page-orders")).toHaveLength(1);
    expect(queryAllByTestId(renderer.container, "panel-tab-page-funding")).toHaveLength(0);

    await act(async () => renderer.unmount());
  });
});
