import { act } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import type { ChartDrawingController, ChartDrawingState } from "./chartDrawingController";
import { DrawingToolbar } from "./DrawingToolbar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const alert = vi.hoisted(() => vi.fn());

vi.mock("../../../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../../../ui/foundation/radius")),
}));
vi.mock("react-native", () => ({
  Alert: { alert },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));

function controllerWith(state: ChartDrawingState): ChartDrawingController {
  return {
    getSnapshot: () => state,
    subscribe: () => () => undefined,
    selectTrendLine: vi.fn(),
    deleteSelected: vi.fn(),
    clearAll: vi.fn(),
    handleHostMessage: vi.fn(),
    connect: vi.fn(() => () => undefined),
  };
}

function getByLabel(container: TestInstance, label: string): TestInstance {
  const matches = container.queryAll((element) => element.props.accessibilityLabel === label);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing accessibility label: ${label}`);
  return match;
}

const i18n = setupI18n({
  locale: "en-US",
  messages: {
    "en-US": {
      "Trend Line": "Trend Line",
      "Drag to position, then tap to place each point":
        "Drag to position, then tap to place each point",
      "Drawing tools": "Drawing tools",
      "Delete selected": "Delete selected",
      "Select a drawing on the chart, then delete it":
        "Select a drawing on the chart, then delete it",
      "Clear drawings": "Clear drawings",
      "Clear drawings?": "Clear drawings?",
      "This removes all drawings for the current market.":
        "This removes all drawings for the current market.",
      Cancel: "Cancel",
      Clear: "Clear",
    },
  },
});

describe("DrawingToolbar", () => {
  it("提供可触达的 Trend Line，并在当前 market 有用户线时开放单删", async () => {
    const controller = controllerWith({
      isReady: true,
      isRestoring: false,
      isTrendLineActive: true,
      isTrendLineConfirmed: true,
      selectedCount: 1,
      drawingCount: 2,
    });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <DrawingToolbar controller={controller} />
        </I18nProvider>,
      ),
    );

    const trendLine = getByLabel(renderer.container, "Trend Line");
    const deleteSelected = getByLabel(renderer.container, "Delete selected");
    expect(trendLine.props.accessibilityHint).toBe(
      "Drag to position, then tap to place each point",
    );
    expect(trendLine.props.disabled).toBe(false);
    expect(trendLine.props.accessibilityState.selected).toBe(true);
    expect(trendLine.props.testID).toBe("drawing-trend-line-active");
    expect(deleteSelected.props.disabled).toBe(false);
    expect(getByLabel(renderer.container, "Drawing tools").props.testID).toBe("drawing-count-2");
    await act(async () => trendLine.props.onPress());
    await act(async () => deleteSelected.props.onPress());

    expect(controller.selectTrendLine).toHaveBeenCalledOnce();
    expect(controller.deleteSelected).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });

  it("清空当前 market 前显示 destructive confirmation", async () => {
    alert.mockClear();
    const controller = controllerWith({
      isReady: true,
      isRestoring: false,
      isTrendLineActive: false,
      isTrendLineConfirmed: false,
      selectedCount: 0,
      drawingCount: 1,
    });
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <DrawingToolbar controller={controller} />
        </I18nProvider>,
      ),
    );

    expect(getByLabel(renderer.container, "Delete selected").props.disabled).toBe(false);
    await act(async () => getByLabel(renderer.container, "Clear drawings").props.onPress());
    const buttons = alert.mock.calls[0]?.[2] as
      | ReadonlyArray<{
          readonly text: string;
          readonly style?: string;
          readonly onPress?: () => void;
        }>
      | undefined;
    const clearButton = buttons?.find((button) => button.style === "destructive");
    expect(alert).toHaveBeenCalledWith(
      "Clear drawings?",
      "This removes all drawings for the current market.",
      expect.any(Array),
    );
    await act(async () => clearButton?.onPress?.());
    expect(controller.clearAll).toHaveBeenCalledOnce();
    await act(async () => renderer.unmount());
  });
});
