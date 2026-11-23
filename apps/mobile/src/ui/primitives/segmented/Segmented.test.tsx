import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Segmented } from "./Segmented";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { platform } = vi.hoisted(() => ({ platform: { OS: "android" as "ios" | "android" } }));

vi.mock("react-native", () => ({
  Platform: platform,
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/ui/swift-ui", () => ({ Host: "Host", Picker: "Picker", Text: "SwiftText" }));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({
  accessibilityIdentifier: (id: string) => ({ accessibilityIdentifier: id }),
  pickerStyle: (style: string) => ({ pickerStyle: style }),
  tag: (value: string) => ({ tag: value }),
}));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ shadow: "#SHADOW" }),
}));

const OPTIONS = [
  { value: "limit", label: "Limit" },
  { value: "market", label: "Market" },
] as const;

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text", "SwiftText"] });
  act(() => renderer.render(node));
  return renderer;
}

function byRole(renderer: Root, role: string): TestInstance[] {
  return renderer.container.queryAll((el) => el.props.accessibilityRole === role);
}

function byTestID(renderer: Root, testID: string): TestInstance {
  const matches = renderer.container.queryAll((el) => el.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("Segmented · iOS 原生", () => {
  beforeEach(() => {
    platform.OS = "ios";
  });

  it("走 Picker(.segmented)：段 = tag 行，选中值进 selection", () => {
    const renderer = render(
      <Segmented options={OPTIONS} value="market" onChange={vi.fn()} small testID="type" />,
    );
    expect(byTestID(renderer, "type").type).toBe("Host");
    const picker = renderer.container.queryAll((el) => el.type === "Picker")[0];
    expect(picker?.props.selection).toBe("market");
    expect(picker?.props.modifiers).toEqual([{ pickerStyle: "segmented" }]);
    const rows = renderer.container.queryAll((el) => el.type === "SwiftText");
    expect(rows.map((row) => [row.props.children, row.props.modifiers])).toEqual([
      ["Limit", [{ tag: "limit" }, { accessibilityIdentifier: "type-limit" }]],
      ["Market", [{ tag: "market" }, { accessibilityIdentifier: "type-checked-market" }]],
    ]);
  });

  it("系统回调新值即派发；不给 testID 不挂 identifier", () => {
    const onChange = vi.fn();
    const renderer = render(<Segmented options={["1D", "1W"]} value="1D" onChange={onChange} />);
    const picker = renderer.container.queryAll((el) => el.type === "Picker")[0];
    act(() => (picker?.props.onSelectionChange as (v: string) => void)("1W"));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("1W");
    expect(
      renderer.container.queryAll((el) => el.type === "SwiftText").map((r) => r.props.modifiers),
    ).toEqual([[{ tag: "1D" }], [{ tag: "1W" }]]);
  });
});

describe("Segmented · Android JS 回退", () => {
  beforeEach(() => {
    platform.OS = "android";
  });

  it("互斥选值 ⇒ radio 语义：容器 radiogroup，各段 checked 态", () => {
    const renderer = render(<Segmented options={OPTIONS} value="market" onChange={vi.fn()} />);
    expect(byRole(renderer, "radiogroup")).toHaveLength(1);
    expect(byRole(renderer, "radio").map((radio) => radio.props.accessibilityState)).toEqual([
      { checked: false },
      { checked: true },
    ]);
  });

  it("切整块内容时可换 tab 语义：容器 tablist，各段 selected 态", () => {
    const renderer = render(
      <Segmented options={OPTIONS} value="limit" onChange={vi.fn()} accessibilityRole="tab" />,
    );
    expect(byRole(renderer, "tablist")).toHaveLength(1);
    expect(byRole(renderer, "radio")).toHaveLength(0);
    expect(byRole(renderer, "tab").map((tab) => tab.props.accessibilityState)).toEqual([
      { selected: true },
      { selected: false },
    ]);
  });

  it("点段回调该段的值；字符串选项的值即文案", () => {
    const onChange = vi.fn();
    const renderer = render(
      <Segmented options={["1D", "1W"]} value="1D" onChange={onChange} testID="range" />,
    );
    act(() => byTestID(renderer, "range-1W").props.onPress());
    expect(onChange).toHaveBeenCalledWith("1W");
  });

  it("testID 锚点：每段 `${testID}-${value}`，选中段文字另挂 `-checked-`", () => {
    const renderer = render(
      <Segmented options={OPTIONS} value="limit" onChange={vi.fn()} testID="type" />,
    );
    byTestID(renderer, "type-limit");
    byTestID(renderer, "type-market");
    expect(byTestID(renderer, "type-checked-limit").children).toEqual(["Limit"]);
    expect(
      renderer.container.queryAll((el) => el.props.testID === "type-checked-market"),
    ).toHaveLength(0);
  });

  it("className 挂在轨道容器上（布局类，如定宽）", () => {
    const renderer = render(
      <Segmented options={OPTIONS} value="limit" onChange={vi.fn()} className="w-40" />,
    );
    const [track] = byRole(renderer, "radiogroup");
    expect(String(track?.props.className)).toContain("w-40");
  });
});
