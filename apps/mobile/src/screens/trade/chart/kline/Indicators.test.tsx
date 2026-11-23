import { act, type ReactNode } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createChartStudyController } from "./chartStudyController";
import { IndicatorsSheet } from "./IndicatorsSheet";
import { IndicatorToolbar } from "./IndicatorToolbar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../ui", async () => {
  const React = await vi.importActual<typeof import("react")>("react");
  return {
    Icon: "Ionicons",
    ...(await vi.importActual("../../../../ui/primitives/divider/Divider")),
    ...(await vi.importActual("../../../../ui/primitives/pill-tabs/PillTabs")),
    IconButton: "IconButton",
    SettingsGroup: "SettingsGroup",
    SettingsRow: "SettingsRow",
    SheetHeader: "SheetHeader",
    // 搜索框用真原语：本文件断言的正是它发布的 role=search + 可访问名。
    ...(await vi.importActual("../../../../ui/patterns/search-field/SearchField")),
    // 本仓不用 flash-list 的官方 mock（它只给 jest 专用 jestSetup.js），假件自己写。
    // key 由假件的 Fragment 提供：renderItem 子树按 ADR-0124 决策 6-3 不准再带显式 key。
    SheetFlashList: ({
      data,
      renderItem,
      ListEmptyComponent,
    }: {
      data: ReadonlyArray<string>;
      renderItem: (info: { item: string }) => ReactNode;
      ListEmptyComponent: ReactNode;
    }) =>
      data.length === 0
        ? ListEmptyComponent
        : data.map((item) =>
            React.createElement(React.Fragment, { key: item }, renderItem({ item })),
          ),
  };
});

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

function getByRole(container: TestInstance, role: string, label: string): TestInstance {
  const matches = container.queryAll(
    (element) =>
      element.props.accessibilityRole === role && element.props.accessibilityLabel === label,
  );
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing ${role}: ${label}`);
  return match;
}

function createReadyController(inject = vi.fn()) {
  const controller = createChartStudyController(inject);
  controller.handleHostMessage({
    tag: "TV",
    type: "study-catalog",
    session: "ETH:en:1",
    runtime: "runtime-1",
    studies: [
      "Moving Average",
      "Moving Average Exponential",
      "Bollinger Bands",
      "Relative Strength Index",
      "MACD",
      "Volume",
      "Stochastic",
    ],
  });
  return { controller, inject };
}

describe("mobile chart indicators", () => {
  beforeEach(() => vi.clearAllMocks());

  it("图例照稿分两段：主图 MA/EMA/BOLL + 副图 VOLUME/MACD/STOCH/RSI，行上不再挂 Indicators 按钮", async () => {
    const { controller } = createReadyController();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <IndicatorToolbar controller={controller} />
        </I18nProvider>,
      ),
    );

    const checkboxes = renderer.container.queryAll(
      (element) => element.props.accessibilityRole === "checkbox",
    );
    expect(checkboxes.map((box) => box.props.accessibilityLabel)).toEqual([
      "MA",
      "EMA",
      "BOLL",
      "VOLUME",
      "MACD",
      "STOCH",
      "RSI",
    ]);
    // 全量目录入口搬进「图表设置」sheet——稿的图例行上没有这颗按钮。
    expect(
      renderer.container.queryAll((element) => element.props.accessibilityLabel === "Indicators"),
    ).toHaveLength(0);

    await act(async () => renderer.unmount());
  });

  it("主图键 forceOverlay，副图键不 overlay（否则 VOLUME 会压在蜡烛上）", async () => {
    const { controller } = createReadyController();
    const toggle = vi.spyOn(controller, "toggleStudy");
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <IndicatorToolbar controller={controller} />
        </I18nProvider>,
      ),
    );

    await act(async () => getByRole(renderer.container, "checkbox", "MA").props.onPress());
    expect(toggle).toHaveBeenLastCalledWith("Moving Average", { forceOverlay: true });
    await act(async () => getByRole(renderer.container, "checkbox", "VOLUME").props.onPress());
    expect(toggle).toHaveBeenLastCalledWith("Volume", { forceOverlay: false });

    await act(async () => renderer.unmount());
  });

  it("激活的快捷指标走 accent 纯文字（照稿），不借涨跌色也不填控件底", async () => {
    const { controller } = createReadyController();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <IndicatorToolbar controller={controller} />
        </I18nProvider>,
      ),
    );

    const ma = getByRole(renderer.container, "checkbox", "MA");
    expect(String(ma.props.className)).not.toContain("bg-fill");

    await act(async () => ma.props.onPress());
    await act(async () =>
      controller.handleHostMessage({
        tag: "TV",
        type: "study-added",
        session: "ETH:en:1",
        runtime: "runtime-1",
        requestId: "study-1",
        name: "Moving Average",
        entityId: "entity-ma",
      }),
    );

    const addedMa = getByRole(renderer.container, "checkbox", "MA");
    expect(addedMa.props.accessibilityState).toEqual({ checked: true, disabled: false });
    // 激活态：不长出控件底（稿是无底纯文字），文字改 accent —— 涨跌色与指标开关无语义关系。
    expect(String(addedMa.props.className)).not.toContain("bg-");
    const label = addedMa.queryAll((element) => element.type === "Text")[0];
    expect(String(label?.props.className)).toContain("text-primary");
    expect(String(label?.props.className)).not.toContain("text-long");

    await act(async () => renderer.unmount());
  });

  it("searches the runtime catalog and exposes add/remove state through accessible controls", async () => {
    const { controller, inject } = createReadyController();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <IndicatorsSheet controller={controller} />
        </I18nProvider>,
      ),
    );

    const search = getByRole(renderer.container, "search", "Search indicators");
    await act(async () => search.props.onChangeText("mac"));
    expect(getByRole(renderer.container, "checkbox", "MACD")).toBeDefined();
    expect(
      renderer.container.queryAll(
        (element) => element.props.accessibilityLabel === "Relative Strength Index",
      ),
    ).toHaveLength(0);

    const macd = getByRole(renderer.container, "checkbox", "MACD");
    expect(macd.props.accessibilityState).toEqual({ checked: false, disabled: false });
    expect(macd.props.accessibilityHint).toBe("Add indicator");
    await act(async () => macd.props.onPress());
    expect(inject).toHaveBeenCalledWith(expect.stringContaining('"name":"MACD"'));
    expect(getByRole(renderer.container, "checkbox", "MACD").props.accessibilityState).toEqual({
      checked: false,
      disabled: true,
      busy: true,
    });

    await act(async () =>
      controller.handleHostMessage({
        tag: "TV",
        type: "study-added",
        session: "ETH:en:1",
        runtime: "runtime-1",
        requestId: "study-1",
        name: "MACD",
        entityId: "entity-macd",
      }),
    );
    const addedMacd = getByRole(renderer.container, "checkbox", "MACD");
    expect(addedMacd.props.accessibilityState).toEqual({ checked: true, disabled: false });
    expect(addedMacd.props.accessibilityHint).toBe("Remove indicator");

    await act(async () => addedMacd.props.onPress());
    expect(inject).toHaveBeenLastCalledWith(expect.stringContaining('"entityId":"entity-macd"'));
    await act(async () =>
      controller.handleHostMessage({
        tag: "TV",
        type: "study-removed",
        session: "ETH:en:1",
        runtime: "runtime-1",
        requestId: "study-2",
        name: "MACD",
        entityId: "entity-macd",
      }),
    );
    expect(getByRole(renderer.container, "checkbox", "MACD").props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
    await act(async () => renderer.unmount());
  });

  it("shows a recoverable create failure without false selected state", async () => {
    const { controller } = createReadyController();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <IndicatorsSheet controller={controller} />
        </I18nProvider>,
      ),
    );
    await act(async () => getByRole(renderer.container, "checkbox", "MACD").props.onPress());
    await act(async () =>
      controller.handleHostMessage({
        tag: "TV",
        type: "study-add-failed",
        session: "ETH:en:1",
        runtime: "runtime-1",
        requestId: "study-1",
        name: "MACD",
        error: "study limit reached",
      }),
    );

    expect(getByRole(renderer.container, "checkbox", "MACD").props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
    const alerts = renderer.container.queryAll(
      (element) => element.props.accessibilityRole === "alert",
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.children).toContain("Couldn’t add MACD. Try again.");
    await act(async () => renderer.unmount());
  });
});
