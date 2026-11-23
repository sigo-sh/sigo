import { act } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { ChartTypeSheet } from "./ChartTypeSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ height: 800, width: 390 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../../../ui/infra/sheet/nativeSheetMetrics")),
  ...(await vi.importActual("../../../../../ui/infra/sheet/SheetScrollView")),
  SheetHeader: "SheetHeader",
}));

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

describe("ChartTypeSheet", () => {
  it("exposes all chart types with one selected option and returns the chosen type", async () => {
    const onSelect = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <ChartTypeSheet value="candles" onSelect={onSelect} />
        </I18nProvider>,
      ),
    );

    const labels = [
      "Bars",
      "Candles",
      "Hollow candles",
      "Line",
      "Line with markers",
      "Step line",
      "Area",
      "HLC area",
      "Baseline",
      "Columns",
      "High-low",
      "Heikin Ashi",
    ];
    const options = labels.map((label) => getByRole(renderer.container, "radio", label));
    expect(options).toHaveLength(12);
    expect(options.map((option) => option.props.accessibilityValue)).toEqual(
      labels.map((text) => ({ text })),
    );
    expect(options.map((option) => option.props.accessibilityState)).toEqual(
      labels.map((label) => ({ selected: label === "Candles" })),
    );

    await act(async () => getByRole(renderer.container, "radio", "HLC area").props.onPress());
    // body 不自关（ADR-0233）：关闭由持有 sheet 的「图表设置」裁决。
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("hlcArea");
    await act(async () => renderer.unmount());
  });
});
