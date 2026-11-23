import { act, type ReactElement } from "react";
import { Text } from "react-native";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { PillTabs } from "./PillTabs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "#TEXT", text3: "#TEXT3", background: "#BG" }),
}));

const OPTIONS = [
  { value: "active", label: "Active" },
  { value: "history", label: "History" },
] as const;

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function byTestID(renderer: Root, testID: string): TestInstance {
  const matches = renderer.container.queryAll((el) => el.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function queryTestID(renderer: Root, testID: string): TestInstance[] {
  return renderer.container.queryAll((el) => el.props.testID === testID);
}

function byRole(renderer: Root, role: string): TestInstance[] {
  return renderer.container.queryAll((el) => el.props.accessibilityRole === role);
}

describe("PillTabs", () => {
  it("默认 tab 语义：容器 tablist，各档 tab + selected 态", () => {
    const renderer = render(
      <PillTabs options={OPTIONS} value="history" onChange={vi.fn()} testID="sub" />,
    );
    expect(byRole(renderer, "tablist")).toHaveLength(1);
    const tabs = byRole(renderer, "tab");
    expect(tabs.map((tab) => tab.props.accessibilityState)).toEqual([
      { selected: false },
      { selected: true },
    ]);
  });

  it("radio 语义：容器 radiogroup，各档 radio + checked 态", () => {
    const renderer = render(
      <PillTabs options={OPTIONS} value="active" onChange={vi.fn()} accessibilityRole="radio" />,
    );
    expect(byRole(renderer, "radiogroup")).toHaveLength(1);
    expect(byRole(renderer, "tab")).toHaveLength(0);
    expect(byRole(renderer, "radio").map((radio) => radio.props.accessibilityState)).toEqual([
      { checked: true },
      { checked: false },
    ]);
  });

  it("点档位回调该档的值；字符串选项的值即文案", () => {
    const onChange = vi.fn();
    const renderer = render(
      <PillTabs options={["1D", "1W"]} value="1D" onChange={onChange} testID="range" />,
    );
    act(() => byTestID(renderer, "range-1W").props.onPress());
    expect(onChange).toHaveBeenCalledWith("1W");
    const [text] = byTestID(renderer, "range-1W").queryAll((el) => el.type === "Text");
    expect(text?.children).toEqual(["1W"]);
  });

  it("testID 锚点：每档 `${testID}-${value}`，只有选中档挂 `-checked-`", () => {
    const renderer = render(
      <PillTabs options={OPTIONS} value="active" onChange={vi.fn()} testID="sub" />,
    );
    byTestID(renderer, "sub-active");
    byTestID(renderer, "sub-history");
    byTestID(renderer, "sub-checked-active");
    expect(queryTestID(renderer, "sub-checked-history")).toHaveLength(0);
  });

  it("不给 testID 就不挂任何锚点", () => {
    const renderer = render(<PillTabs options={OPTIONS} value="active" onChange={vi.fn()} />);
    expect(renderer.container.queryAll((el) => el.props.testID !== undefined)).toHaveLength(0);
  });

  it("选项可另给读屏名", () => {
    const renderer = render(
      <PillTabs
        options={[{ value: "1h", label: "1H", accessibilityLabel: "1h" }]}
        value="1h"
        onChange={vi.fn()}
        accessibilityRole="radio"
      />,
    );
    expect(byRole(renderer, "radio")[0]?.props.accessibilityLabel).toBe("1h");
  });

  it("选项可带前置图标与「有新内容」圆点；圆点按值挂锚点，不带就没有", () => {
    const renderer = render(
      <PillTabs
        options={[
          { value: "general", label: "general", leading: <Text testID="glyph-general">#</Text> },
          { value: "news", label: "news", dot: true },
        ]}
        value="general"
        onChange={vi.fn()}
        testID="ch"
      />,
    );
    expect(byTestID(renderer, "glyph-general").children).toEqual(["#"]);
    expect(queryTestID(renderer, "ch-dot-news")).toHaveLength(1);
    expect(queryTestID(renderer, "ch-dot-general")).toHaveLength(0);
  });

  it("solid 变体：每档都有底，选中档前景色底 + 反色字，未选中 fill-2 底 + 前景字", () => {
    const renderer = render(
      <PillTabs options={OPTIONS} value="active" onChange={vi.fn()} variant="solid" testID="s" />,
    );
    expect(byTestID(renderer, "s-active").props.className).toContain("bg-foreground");
    expect(byTestID(renderer, "s-history").props.className).toContain("bg-fill-2");
    expect(byTestID(renderer, "s-checked-active").props.className).toContain("text-background");
  });

  it("默认 fill 变体：未选中档无底", () => {
    const renderer = render(
      <PillTabs options={OPTIONS} value="active" onChange={vi.fn()} testID="f" />,
    );
    expect(byTestID(renderer, "f-history").props.className).not.toContain("bg-");
  });

  it("值不在选项里时没有选中档", () => {
    const renderer = render(
      <PillTabs options={OPTIONS} value="elsewhere" onChange={vi.fn()} testID="sub" />,
    );
    expect(
      byRole(renderer, "tab").every((tab) => tab.props.accessibilityState.selected === false),
    ).toBe(true);
    expect(
      renderer.container.queryAll((el) => /-checked-/.test(String(el.props.testID))),
    ).toHaveLength(0);
  });

  it("scrollable 时容器换成横向 ScrollView，仍带容器语义", () => {
    const renderer = render(
      <PillTabs options={OPTIONS} value="active" onChange={vi.fn()} scrollable />,
    );
    const [scroll] = renderer.container.queryAll((el) => el.type === "ScrollView");
    expect(scroll?.props.horizontal).toBe(true);
    expect(scroll?.props.accessibilityRole).toBe("tablist");
  });

  describe("overflow", () => {
    it("未选中二级档：显示占位文案，是按钮不是档位，点它回调 onPress 而非 onChange", () => {
      const onChange = vi.fn();
      const onPress = vi.fn();
      const renderer = render(
        <PillTabs
          options={OPTIONS}
          value="active"
          onChange={onChange}
          accessibilityRole="radio"
          testID="iv"
          overflow={{ label: "More", accessibilityLabel: "More intervals", onPress }}
        />,
      );
      const more = byTestID(renderer, "iv-overflow");
      expect(more.props.accessibilityRole).toBe("button");
      expect(more.props.accessibilityLabel).toBe("More intervals");
      expect(more.props.accessibilityValue).toBeUndefined();
      const [text] = more.queryAll((el) => el.type === "Text");
      expect(text?.children).toEqual(["More"]);
      expect(String(text?.props.className)).toContain("font-medium");
      act(() => more.props.onPress());
      expect(onPress).toHaveBeenCalledOnce();
      expect(onChange).not.toHaveBeenCalled();
    });

    it("当前值在二级选单里：就地显示该档并挂选中锚点，读屏值念该档", () => {
      const renderer = render(
        <PillTabs
          options={OPTIONS}
          value="2h"
          onChange={vi.fn()}
          accessibilityRole="radio"
          testID="iv"
          overflow={{
            label: "More",
            accessibilityLabel: "More intervals",
            selected: { value: "2h", label: "2H", accessibilityLabel: "2h" },
            onPress: vi.fn(),
          }}
        />,
      );
      const more = byTestID(renderer, "iv-overflow");
      expect(more.props.accessibilityValue).toEqual({ text: "2h" });
      const checked = byTestID(renderer, "iv-checked-2h");
      expect(checked.children).toEqual(["2H"]);
      expect(String(checked.props.className)).not.toContain("font-mono");
      expect(
        byRole(renderer, "radio").every((r) => r.props.accessibilityState.checked === false),
      ).toBe(true);
    });

    it("mono：选中 700，未选中的溢出档仍是 mono 500", () => {
      const renderer = render(
        <PillTabs
          options={["1H", "4H"]}
          value="1H"
          onChange={vi.fn()}
          mono
          testID="iv"
          overflow={{ label: "More", accessibilityLabel: "More intervals", onPress: vi.fn() }}
        />,
      );
      expect(String(byTestID(renderer, "iv-checked-1H").props.className)).toContain(
        "font-mono-bold",
      );
      const more = byTestID(renderer, "iv-overflow");
      const [text] = more.queryAll((el) => el.type === "Text");
      expect(String(text?.props.className)).toContain("font-mono-medium");
      expect(String(text?.props.className)).not.toContain("font-mono-bold");
    });
  });
});
