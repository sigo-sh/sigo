import { act, type ReactElement } from "react";
import { Text } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { GridCell } from "./GridCell";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));

function render(node: ReactElement) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function texts(container: TestInstance): TestInstance[] {
  return container.queryAll((el) => el.type === "Text");
}

/** 第 2 个 Text 是值文本（第 1 个是 label）。 */
function valueText(container: TestInstance): TestInstance {
  const value = texts(container)[1];
  if (value === undefined) throw new Error("Missing value Text");
  return value;
}

describe("GridCell", () => {
  it("渲染 label 与 value，透传 testID；无 onPress 时不是按钮", async () => {
    const renderer = render(<GridCell label="Price" value="$60,000" testID="order-price" />);

    expect(texts(renderer.container).map((t) => String(t.children))).toEqual(["Price", "$60,000"]);
    expect(renderer.container.queryAll((el) => el.props.testID === "order-price")).toHaveLength(1);
    expect(
      renderer.container.queryAll((el) => el.props.accessibilityRole === "button"),
    ).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it.each([
    [undefined, "text-foreground"],
    ["long", "text-long"],
    ["short", "text-short"],
    ["neutral", "text-text-3"],
  ] as const)("tone=%s ⇒ 值文本 %s", async (tone, expected) => {
    const renderer = render(<GridCell label="Funding" value="+$1" tone={tone} />);
    expect(String(valueText(renderer.container).props.className)).toContain(expected);
    await act(async () => renderer.unmount());
  });

  it("给了 onPress ⇒ 整格是带读屏名的按钮，点按触发回调", async () => {
    const onPress = vi.fn();
    const renderer = render(
      <GridCell label="Margin" value="$61" onPress={onPress} accessibilityLabel="Adjust margin" />,
    );

    const [button] = renderer.container.queryAll((el) => el.props.accessibilityRole === "button");
    expect(button?.props.accessibilityLabel).toBe("Adjust margin");
    act(() => (button?.props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });

  it("valueNode 顶替纯文本值，trailing 跟在值后", async () => {
    const renderer = render(
      <GridCell
        label="TP/SL"
        value="ignored"
        valueNode={<Text>$72k / $60k</Text>}
        trailing={<Text>View</Text>}
      />,
    );

    expect(texts(renderer.container).map((t) => String(t.children))).toEqual([
      "TP/SL",
      "$72k / $60k",
      "View",
    ]);
    await act(async () => renderer.unmount());
  });
});
