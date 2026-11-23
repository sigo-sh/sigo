// SIGLA-796：ChoiceSheet 单选下沉 sheet 单门——Preferences 的 Theme / Language 与票据的
// Size unit / TIF 共用。**本件只回调、不自关**：票据侧的选择可能被 order-ticket 拒，关不关归容器。
import { act, createElement, type ReactNode } from "react";
import { Text } from "react-native";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { sheetBodyListMaxHeight } from "../../infra/sheet/nativeSheetMetrics";
import { ChoiceSheet } from "./ChoiceSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { dismissSheetMock } = vi.hoisted(() => ({ dismissSheetMock: vi.fn() }));

vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  useWindowDimensions: () => ({ height: 800, width: 390 }),
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#00FF00", text3: "#999999" }),
}));
vi.mock("../sheet-header/SheetHeader", () => ({
  SheetHeader: ({ title, right }: { title: ReactNode; right?: ReactNode }) =>
    createElement("View", null, createElement("Text", { testID: "sheet-title" }, title), right),
}));

const OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

function render(
  value: (typeof OPTIONS)[number]["value"],
  onSelect: (value: string) => void,
  options: ReadonlyArray<{
    value: (typeof OPTIONS)[number]["value"];
    label: string;
    description?: string;
    testID?: string;
  }> = OPTIONS,
) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <ChoiceSheet
        title="Theme"
        testID="theme-choice"
        options={options}
        value={value}
        onSelect={onSelect}
      />,
    ),
  );
  return renderer.container;
}

function byTestID(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing ${testID}`);
  return match;
}

describe("ChoiceSheet", () => {
  it("标记当前值选中，其余不选中", () => {
    const container = render("light", vi.fn());

    expect(byTestID(container, "theme-choice-light").props.accessibilityState).toEqual({
      selected: true,
    });
    expect(byTestID(container, "theme-choice-system").props.accessibilityState).toEqual({
      selected: false,
    });
    expect(byTestID(container, "theme-choice-dark").props.accessibilityState).toEqual({
      selected: false,
    });
  });

  it("点选项即回调新值，但**不**关闭 sheet（关闭策略归容器）", () => {
    dismissSheetMock.mockClear();
    const onSelect = vi.fn();
    const container = render("system", onSelect);

    act(() => {
      const onPress = byTestID(container, "theme-choice-dark").props.onPress as () => void;
      onPress();
    });

    expect(onSelect).toHaveBeenCalledExactlyOnceWith("dark");
    expect(dismissSheetMock).not.toHaveBeenCalled();
  });

  it("说明句渲染并进读屏 hint；testID 可由选项覆盖", () => {
    const container = render("system", vi.fn(), [
      { value: "system", label: "System", description: "跟随系统", testID: "theme-choice-sys" },
      { value: "dark", label: "Dark" },
    ]);

    const described = byTestID(container, "theme-choice-sys");
    expect(described.props.accessibilityHint).toBe("跟随系统");
    expect(byTestID(container, "theme-choice-dark").props.accessibilityHint).toBeUndefined();
  });

  it("标题透传给 SheetHeader", () => {
    const container = render("system", vi.fn());
    expect(byTestID(container, "sheet-title").props.children).toBe("Theme");
  });

  it("动态高 wrap-content：根不 flex-1，列表封顶内滚", () => {
    const container = render("system", vi.fn());
    expect(byTestID(container, "theme-choice-sheet").props.className).toBeUndefined();
    const lists = container.queryAll((element) => element.type === "ScrollView");
    expect(lists).toHaveLength(1);
    expect(lists[0]?.props.style).toEqual({ maxHeight: sheetBodyListMaxHeight(800) });
  });

  it("不传 value 即动作列表：行是 menuitem、无选中态，tone short 行走 short 色（破坏性动作）", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    const onSelect = vi.fn();
    act(() =>
      renderer.render(
        <ChoiceSheet
          title="Bot"
          testID="bot-actions"
          options={[
            { value: "rename", label: "Rename" },
            { value: "delete", label: "Delete", tone: "short" },
          ]}
          onSelect={onSelect}
        />,
      ),
    );
    const container = renderer.container;

    expect(byTestID(container, "bot-actions-sheet").props.accessibilityRole).toBe("menu");
    const rename = byTestID(container, "bot-actions-rename");
    expect(rename.props.accessibilityRole).toBe("menuitem");
    expect(rename.props.accessibilityState).toBeUndefined();
    const labels = container.queryAll((element) => element.type === "Text");
    expect(labels.find((t) => t.props.children === "Delete")?.props.className).toContain(
      "text-short",
    );
    expect(labels.find((t) => t.props.children === "Rename")?.props.className).toContain(
      "text-foreground",
    );

    act(() => (byTestID(container, "bot-actions-delete").props.onPress as () => void)());
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("delete");
  });

  it("headerRight 落进标题行右侧（Number formatting 的 Reset），不传则不占位", () => {
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() =>
      renderer.render(
        <ChoiceSheet
          title="Number formatting"
          testID="number-format-choice"
          options={OPTIONS}
          value="system"
          onSelect={() => undefined}
          headerRight={<Text testID="header-reset">Reset</Text>}
        />,
      ),
    );
    expect(renderer.container.queryAll((e) => e.props.testID === "header-reset")).toHaveLength(1);
    expect(
      render("system", () => undefined).queryAll((e) => e.props.testID === "header-reset"),
    ).toHaveLength(0);
  });
});
