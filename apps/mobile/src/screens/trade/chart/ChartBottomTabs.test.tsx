import { act, createElement, useImperativeHandle, type ReactNode, type Ref } from "react";
import { View } from "react-native";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "@sigla/perps/testing";

import { ChartBottomTabs } from "./ChartBottomTabs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
// 指示条与 pager 高度走 reanimated；这里不断言几何，只要它渲染得出来 ⇒ 默认档即可。
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
// pager 的原生命令（点击 tab 走 setPage）在 node 里没有实现，给一只记账用的替身。
const setPage = vi.hoisted(() => vi.fn());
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
vi.mock("../../../ui", async () => {
  const { SwipeTabs } = await vi.importActual<typeof import("../../../ui")>(
    "../../../ui/patterns/swipe-tabs/SwipeTabs",
  );
  return { SwipeTabs };
});
vi.mock("./order-book/ChartOrderBookTab", () => ({
  ChartOrderBookTab: () => <View testID="chart-test-panel-book" />,
}));
vi.mock("./recent-trades/ChartRecentTradesTab", () => ({
  ChartRecentTradesTab: () => <View testID="chart-test-panel-trades" />,
}));
vi.mock("./recent-trades/RecentTradesFailureFixture", () => ({
  RecentTradesFailureFixture: () => <View testID="chart-test-panel-trades-fixture" />,
}));
vi.mock("./funding/ChartFundingTab", () => ({
  ChartFundingTab: () => <View testID="chart-test-panel-funding" />,
}));
vi.mock("./order-book/ChartOrderBookGroupingTrigger", () => ({
  ChartOrderBookGroupingTrigger: () => <View testID="chart-test-grouping-trigger" />,
}));

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});
const i18n = setupI18n({
  locale: "zh-CN",
  messages: {
    "zh-CN": {
      "Order book": "订单簿",
      "Recent trades": "最近成交",
      Funding: "资金费率",
    },
  },
});

function getByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

describe("ChartBottomTabs", () => {
  it("中文 locale 下仍用稳定 testID 暴露三个 tab 并切换最近成交", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <ChartBottomTabs market={market} />
        </I18nProvider>,
      ),
    );

    getByTestId(renderer.container, "chart-tab-book");
    const tradesTab = getByTestId(renderer.container, "chart-tab-trades");
    getByTestId(renderer.container, "chart-tab-funding");
    getByTestId(renderer.container, "chart-test-panel-book");

    await act(async () => tradesTab.props.onPress());
    getByTestId(renderer.container, "chart-test-panel-trades");

    await act(async () => renderer.unmount());
  });

  it("档位聚合入口只挂在 Book tab 的 tab 行（照稿），切走即卸载", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <ChartBottomTabs market={market} />
        </I18nProvider>,
      ),
    );

    getByTestId(renderer.container, "chart-test-grouping-trigger");

    await act(async () => getByTestId(renderer.container, "chart-tab-funding").props.onPress());
    expect(
      renderer.container.queryAll(
        (element) => element.props.testID === "chart-test-grouping-trigger",
      ),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("显式 dev fixture 选择确定性 Recent Trades failure/recovery 面板", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <ChartBottomTabs market={market} recentTradesFailureFixture />
        </I18nProvider>,
      ),
    );

    await act(async () => getByTestId(renderer.container, "chart-tab-trades").props.onPress());
    getByTestId(renderer.container, "chart-test-panel-trades-fixture");
    expect(
      renderer.container.queryAll((element) => element.props.testID === "chart-test-panel-trades"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });
});
