import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { Input } from "./Input";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ TextInput: "TextInput" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ text3: "#6b7280" }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (descriptor: string | { id: string; message?: string }) =>
      typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id),
  }),
}));

function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function getInput(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.type === "TextInput");
  const match = matches[0];
  if (match === undefined) throw new Error("Missing TextInput");
  return match;
}

describe("Input", () => {
  it("placeholder 色单点从主题取，消费点不必各写一次", async () => {
    const renderer = render(<Input accessibilityLabel="Amount" value="" onChangeText={vi.fn()} />);

    expect(getInput(renderer.container).props.placeholderTextColor).toBe("#6b7280");
    await act(async () => renderer.unmount());
  });

  it("无障碍名称原样落到输入本体（sheet 外的框多半没有可见 label）", async () => {
    const renderer = render(
      <Input accessibilityLabel="Chase distance" value="1" onChangeText={vi.fn()} />,
    );

    expect(getInput(renderer.container).props.accessibilityLabel).toBe("Chase distance");
    await act(async () => renderer.unmount());
  });

  it("其余 TextInput props 全透传（className / inputMode / 受控值与回调）", async () => {
    const onChangeText = vi.fn();
    const renderer = render(
      <Input
        accessibilityLabel="Price"
        testID="price"
        value="42"
        onChangeText={onChangeText}
        inputMode="decimal"
        className="text-center font-mono-bold"
      />,
    );

    const input = getInput(renderer.container);
    expect(input.props.testID).toBe("price");
    expect(input.props.value).toBe("42");
    expect(input.props.inputMode).toBe("decimal");
    expect(String(input.props.className)).toBe("text-center font-mono-bold");

    await act(async () => input.props.onChangeText("43"));
    expect(onChangeText).toHaveBeenCalledWith("43");
    await act(async () => renderer.unmount());
  });

  it("数字键盘（decimal-pad）自动补上「完成」条（SIGLA-790）", async () => {
    const renderer = render(
      <Input
        accessibilityLabel="Price"
        value="1"
        onChangeText={vi.fn()}
        keyboardType="decimal-pad"
      />,
    );

    expect(getInput(renderer.container).props.inputAccessoryViewButtonLabel).toBe("Done");
    await act(async () => renderer.unmount());
  });

  it("非数字键盘不出条，行为零变化", async () => {
    const renderer = render(
      <Input accessibilityLabel="Chase distance" value="" onChangeText={vi.fn()} />,
    );

    expect(getInput(renderer.container).props.inputAccessoryViewButtonLabel).toBeUndefined();
    await act(async () => renderer.unmount());
  });
});
