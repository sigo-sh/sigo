// 多行盒式输入 `TextareaField`：label / 读屏名契约、多行本体、字数计。输入本体是 `Input`，宿主恒为 sheet 外。
import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { TextareaField } from "./TextareaField";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Text: "Text", TextInput: "TextInput", View: "View" }));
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
  const match = container.queryAll((element) => element.type === "TextInput")[0];
  if (match === undefined) throw new Error("Missing input");
  return match;
}

function texts(container: TestInstance): string[] {
  return container
    .queryAll((element) => element.type === "Text")
    .map((element) => element.children.join(""));
}

describe("TextareaField", () => {
  it("label 可见且默认充当读屏名；本体是多行 Input，min-h 挂在本体上（空白处也能 focus）", async () => {
    const onChangeText = vi.fn();
    const renderer = render(
      <TextareaField label="Instructions" value="" onChangeText={onChangeText} testID="ta" />,
    );
    const input = getInput(renderer.container);
    expect(texts(renderer.container)).toContain("Instructions");
    expect(input.props.accessibilityLabel).toBe("Instructions");
    expect(input.props.multiline).toBe(true);
    expect(input.props.testID).toBe("ta");
    expect(input.props.className).toContain("min-h-28");
    act(() => input.props.onChangeText("hi"));
    expect(onChangeText).toHaveBeenCalledWith("hi");
    await act(async () => renderer.unmount());
  });

  it("读屏名可覆盖；给 maxLength 才有字数计并透传给本体", async () => {
    const renderer = render(
      <TextareaField
        label="Instructions"
        accessibilityLabel="Bot instructions"
        value="abc"
        onChangeText={vi.fn()}
        maxLength={10}
      />,
    );
    const input = getInput(renderer.container);
    expect(input.props.accessibilityLabel).toBe("Bot instructions");
    expect(input.props.maxLength).toBe(10);
    expect(texts(renderer.container)).toContain("3 / 10");
    await act(async () => renderer.unmount());

    const plain = render(<TextareaField label="Notes" value="abc" onChangeText={vi.fn()} />);
    expect(texts(plain.container).some((text) => text.includes(" / "))).toBe(false);
    await act(async () => plain.unmount());
  });

  it("grouped：label 作页眉、字数计与注释都在，读屏名仍可覆盖", async () => {
    const renderer = render(
      <TextareaField
        variant="grouped"
        label="Each time, the bot will"
        accessibilityLabel="What the bot does each time"
        footer="Routines only read."
        value="abc"
        onChangeText={vi.fn()}
        maxLength={2000}
      />,
    );
    expect(texts(renderer.container)).toEqual([
      "Each time, the bot will",
      "3 / 2000",
      "Routines only read.",
    ]);
    const input = getInput(renderer.container);
    expect(input.props.accessibilityLabel).toBe("What the bot does each time");
    expect(input.props.className).toContain("min-h-[110px]");
    await act(async () => renderer.unmount());
  });
});
