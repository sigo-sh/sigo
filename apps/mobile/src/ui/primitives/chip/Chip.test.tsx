import { act, type ReactElement } from "react";
import { View } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { Chip } from "./Chip";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "#FOREGROUND", text3: "#TEXT3" }),
}));

function render(node: ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container.children[0] as TestInstance;
}

function childTypes(root: TestInstance): string[] {
  return root.children.map((child) => (typeof child === "string" ? child : String(child.type)));
}

describe("Chip", () => {
  it("variant=suggestion：聊天起手提示的卡面大胶囊（稿 `mobile-bot-chat`），文字用正文档、不带选中态色", () => {
    const root = render(<Chip variant="suggestion">What moved overnight?</Chip>);
    expect(root.props.className).toContain("rounded-full");
    expect(root.props.className).toContain("bg-card");
    expect(root.props.className).not.toContain("bg-fill");
    const [text] = root.queryAll((el) => el.type === "Text");
    expect(text?.props.className).toContain("text-body");
    expect(text?.props.className).toContain("text-foreground");
  });

  it("默认 button 语义，on 报 selected，点按回调", () => {
    const onPress = vi.fn();
    const root = render(
      <Chip on onPress={onPress} testID="chip">
        Crypto
      </Chip>,
    );
    expect(root.props.accessibilityRole).toBe("button");
    expect(root.props.accessibilityState).toEqual({ selected: true, disabled: false });
    expect(root.props.testID).toBe("chip");
    act(() => root.props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("rightIcon 渲染在文字右侧，颜色随 on 态", () => {
    const off = render(<Chip rightIcon="chevron-down">All</Chip>);
    expect(childTypes(off)).toEqual(["Text", "Ionicons"]);
    const [offIcon] = off.queryAll((el) => el.type === "Ionicons");
    expect(offIcon?.props).toMatchObject({ name: "chevron-down", color: "#TEXT3" });

    const on = render(
      <Chip on rightIcon="chevron-down">
        Buy
      </Chip>,
    );
    const [onIcon] = on.queryAll((el) => el.type === "Ionicons");
    expect(onIcon?.props.color).toBe("#FOREGROUND");
  });

  it("leftIcon 在文字左侧，媒体槽在最左", () => {
    const root = render(
      <Chip media={<View testID="media" />} leftIcon="close">
        Clear
      </Chip>,
    );
    expect(childTypes(root)).toEqual(["View", "Ionicons", "Text"]);
  });

  it("下拉筛选：读屏名是轴名，当前值走 accessibilityValue", () => {
    const root = render(
      <Chip accessibilityLabel="Type" accessibilityValue={{ text: "All" }} rightIcon="chevron-down">
        All
      </Chip>,
    );
    expect(root.props.accessibilityLabel).toBe("Type");
    expect(root.props.accessibilityValue).toEqual({ text: "All" });
  });

  it("role=checkbox：on 报成 checked", () => {
    const root = render(
      <Chip role="checkbox" on>
        Aggregate
      </Chip>,
    );
    expect(root.props.accessibilityRole).toBe("checkbox");
    expect(root.props.accessibilityState).toEqual({ checked: true, disabled: false });
  });

  it("disabled 不可点并报 disabled", () => {
    const root = render(<Chip disabled>1Y</Chip>);
    expect(root.props.disabled).toBe(true);
    expect(root.props.accessibilityState).toMatchObject({ disabled: true });
  });
});
