import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MarginModeSheetView } from "./MarginModeSheetView";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (message: string | { id: string; message?: string }) =>
      typeof message === "string" ? message : (message.message ?? message.id),
  }),
}));
vi.mock("../../../../ui", () => ({
  Icon: "Ionicons",
  Button: ({
    children,
    ...props
  }: {
    children: string;
    disabled?: boolean;
    onPress?: () => void;
  }) =>
    createElement("Button", {
      ...props,
      accessibilityLabel: children,
      accessibilityRole: "button",
    }),
}));

function getByRole(container: TestInstance, role: string, name: string): TestInstance {
  const matches = container.queryAll(
    (element) =>
      element.props.accessibilityRole === role && element.props.accessibilityLabel === name,
  );
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("MarginModeSheetView", () => {
  const onSelect = vi.fn();
  const onConfirm = vi.fn();

  beforeEach(() => {
    onSelect.mockReset();
    onConfirm.mockReset();
  });

  it("open orders 不构成 gate 时两个模式可选，确认只调用提交回调", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        <MarginModeSheetView
          selected="cross"
          gate={{ disabled: false, reason: null }}
          disabled={false}
          isPending={false}
          onSelect={onSelect}
          onConfirm={onConfirm}
        />,
      );
    });

    const cross = getByRole(renderer.container, "radio", "Cross");
    const isolated = getByRole(renderer.container, "radio", "Isolated");
    expect(cross.props.accessibilityState).toEqual({ disabled: false, selected: true });
    expect(isolated.props.accessibilityState).toEqual({ disabled: false, selected: false });

    await act(async () => isolated.props.onPress());
    expect(onSelect).toHaveBeenCalledWith("isolated");

    const confirm = getByRole(renderer.container, "button", "Confirm");
    expect(confirm.props.disabled).toBe(false);
    await act(async () => confirm.props.onPress());
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await act(async () => renderer.unmount());
  });
  // SIGLA-498：Confirm 的可按性由父注入的成品写动作 disabled 决定（值没变 / 未确认的写也算）。
  it("成品写动作 disabled 时 Confirm 不可按，即便结构性 gate 放行", async () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () => {
      renderer.render(
        <MarginModeSheetView
          selected="cross"
          gate={{ disabled: false, reason: null }}
          disabled
          isPending={false}
          onSelect={onSelect}
          onConfirm={onConfirm}
        />,
      );
    });

    expect(getByRole(renderer.container, "button", "Confirm").props.disabled).toBe(true);
    await act(async () => renderer.unmount());
  });
});
