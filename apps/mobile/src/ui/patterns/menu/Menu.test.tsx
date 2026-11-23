// SIGLA-1677：Menu（pull-down）——iOS 走 @expo/ui 的 SwiftUI Menu + inline Picker（系统勾选），
// Android 退化成 ChoiceSheet：点触发件开本件自持的原生 sheet（SIGLA-1917，真 `Sheet` + 原生替身），
// 选中即关、关闭完成后才回调；取消不回调。
import { act, createElement, useEffect, useState, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { nativeSheetFake } from "../../infra/sheet/nativeSheetFake";
import { Sheet } from "../../infra/sheet/Sheet";
import { useSheet } from "../../infra/sheet/useSheet";
import { Menu } from "./Menu";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { platform } = vi.hoisted(() => ({
  platform: { OS: "ios" as "ios" | "android" },
}));

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: platform,
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/ui/swift-ui", () => ({
  Host: "Host",
  RNHostView: "RNHostView",
  Picker: "Picker",
  Text: "SwiftText",
  // label 是 prop 不是子节点：替身把它渲染出来，触发件才查得到
  Menu: ({
    label,
    children,
    modifiers,
  }: {
    label: ReactNode;
    children: ReactNode;
    modifiers?: unknown[];
  }) => createElement("SwiftMenu", { modifiers }, label, children),
}));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({
  tag: (value: string) => ({ tag: value }),
  pickerStyle: (style: string) => ({ pickerStyle: style }),
  tint: (color: string) => ({ tint: color }),
  accessibilityIdentifier: (id: string) => ({ accessibilityIdentifier: id }),
  accessibilityLabel: (label: string) => ({ accessibilityLabel: label }),
}));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#INFO", background: "#ffffff" }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("@lingui/react", () => ({
  useLingui: () => ({
    _: (d: string | { id: string; message?: string }) =>
      typeof d === "string" ? d : (d.message ?? d.id),
  }),
}));
vi.mock("../../../platform/feedback/feedback", () => ({
  notify: () => undefined,
  connectFeedbackSheetGate: () => undefined,
}));
vi.mock("../../../platform/theme/ThemeScope", () => ({
  ThemeScope: ({ children }: { children: ReactNode }) => children,
}));
// 选项 body 只看收到的 props 与回调：行形态归 ChoiceSheet.test。
vi.mock("../choice-sheet/ChoiceSheet", () => ({
  ChoiceSheet: (props: Record<string, unknown>) => createElement("ChoiceSheet", props),
}));

const OPTIONS = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
] as const;

function render(onSelect: (value: string) => void = vi.fn(), accessibilityLabel?: string) {
  const renderer = createRoot({ textComponentTypes: ["Text", "SwiftText"] });
  roots.push(renderer);
  act(() =>
    renderer.render(
      <Menu
        title="Repeat"
        testID="repeat-menu"
        accessibilityLabel={accessibilityLabel}
        options={OPTIONS}
        value="weekly"
        onSelect={onSelect}
      >
        <Text testID="trigger">Weekly</Text>
      </Menu>,
    ),
  );
  return renderer.container;
}

function Text({ children, testID }: { children: ReactNode; testID?: string }) {
  return createElement("Text", { testID }, children);
}

function one(container: TestInstance, predicate: (node: TestInstance) => boolean): TestInstance {
  const matches = container.queryAll(predicate);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error("missing");
  return match;
}

const roots: ReturnType<typeof createRoot>[] = [];

afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  nativeSheetFake.reset();
});

describe("Menu · iOS", () => {
  beforeEach(() => {
    platform.OS = "ios";
  });

  it("触发件渲染在 SwiftUI Menu 的 label 里，选项是 inline Picker 的 tag 行", () => {
    const container = render();
    expect(container.queryAll((n) => n.props.testID === "trigger")).toHaveLength(1);

    // testID 走 SwiftUI identifier 挂在系统按钮上，Host 不再带（iOS 27 不透出 RN testID）
    expect(one(container, (n) => n.type === "SwiftMenu").props.modifiers).toEqual([
      { accessibilityIdentifier: "repeat-menu" },
    ]);
    expect(container.queryAll((n) => n.type === "Host" && n.props.testID !== undefined)).toEqual(
      [],
    );

    const picker = one(container, (n) => n.type === "Picker");
    expect(picker.props.selection).toBe("weekly");
    expect(picker.props.modifiers).toEqual([{ pickerStyle: "inline" }, { tint: "#INFO" }]);
    const rows = container.queryAll((n) => n.type === "SwiftText");
    expect(rows.map((n) => [n.props.children, n.props.modifiers])).toEqual([
      ["Daily", [{ tag: "daily" }]],
      ["Weekly", [{ tag: "weekly" }]],
    ]);
  });

  it("给了读屏名：挂到系统按钮上，与 identifier 并列", () => {
    const container = render(vi.fn(), "Repeat: Weekly");
    expect(one(container, (n) => n.type === "SwiftMenu").props.modifiers).toEqual([
      { accessibilityIdentifier: "repeat-menu" },
      { accessibilityLabel: "Repeat: Weekly" },
    ]);
  });

  it("Picker 选中即回调新值，不碰 sheet", () => {
    const onSelect = vi.fn();
    const container = render(onSelect);
    act(() =>
      (one(container, (n) => n.type === "Picker").props.onSelectionChange as (v: string) => void)(
        "daily",
      ),
    );
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("daily");
    expect(container.queryAll((n) => n.type === "ChoiceSheet")).toHaveLength(0);
  });
});

describe("Menu · Android 退化", () => {
  beforeEach(() => {
    platform.OS = "android";
  });

  const choices = (container: ReturnType<typeof render>) =>
    container.queryAll((n) => n.type === "ChoiceSheet");
  const press = async (container: ReturnType<typeof render>) =>
    act(async () =>
      (one(container, (n) => n.props.testID === "repeat-menu").props.onPress as () => void)(),
    );

  it("不渲染 SwiftUI；点触发件呈现自持 sheet（标题 + 当前档）", async () => {
    const container = render();
    expect(container.queryAll((n) => n.type === "Host")).toHaveLength(0);
    expect(choices(container)).toHaveLength(0);

    const trigger = one(container, (n) => n.props.testID === "repeat-menu");
    expect(trigger.props.accessibilityRole).toBe("button");
    await press(container);

    expect(nativeSheetFake.sheet("repeat-menu-native-sheet").presentCalls).toBe(1);
    expect(one(container, (n) => n.type === "ChoiceSheet").props).toMatchObject({
      title: "Repeat",
      value: "weekly",
      testID: "repeat-menu",
    });
  });

  it("读屏名落在触发 Pressable 上", () => {
    const container = render(vi.fn(), "Repeat: Weekly");
    expect(one(container, (n) => n.props.testID === "repeat-menu").props.accessibilityLabel).toBe(
      "Repeat: Weekly",
    );
  });

  it("选中：先关 sheet，关闭完成后才回调一次", async () => {
    nativeSheetFake.autoSettle = false;
    const onSelect = vi.fn();
    const container = render(onSelect);
    await press(container);
    const sheet = nativeSheetFake.sheet("repeat-menu-native-sheet");
    await act(async () => sheet.completePresent());

    await act(async () =>
      (one(container, (n) => n.type === "ChoiceSheet").props.onSelect as (v: string) => void)(
        "daily",
      ),
    );
    expect(sheet.dismissCalls).toBe(1);
    expect(onSelect).not.toHaveBeenCalled();

    await act(async () => sheet.completeDismiss());
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("daily");
    expect(choices(container)).toHaveLength(0);
  });

  it("下拉 / 遮罩 / 返回键取消：不回调，之后可再次打开", async () => {
    const onSelect = vi.fn();
    const container = render(onSelect);
    await press(container);
    await act(async () => nativeSheetFake.sheet("repeat-menu-native-sheet").userDismiss());
    expect(onSelect).not.toHaveBeenCalled();
    expect(choices(container)).toHaveLength(0);

    await press(container);
    expect(choices(container)).toHaveLength(1);
    expect(nativeSheetFake.sheet("repeat-menu-native-sheet").presentCalls).toBe(2);
  });
});

describe("Menu · Android 退化 · 原生 sheet 内（SIGLA-1916）", () => {
  beforeEach(() => {
    platform.OS = "android";
  });

  let presentParent: () => void = () => undefined;

  /** 父表单：原生 sheet 里一个带本地草稿的输入 + 一个 Menu。 */
  function ParentForm({ onSelect }: { onSelect: (value: string) => void }) {
    const parent = useSheet();
    const [draft, setDraft] = useState("");
    useEffect(() => {
      presentParent = () => void parent.present();
    });
    return (
      <Sheet controller={parent} testID="parent-form">
        <Text testID="draft">{draft}</Text>
        {createElement("Pressable", { testID: "type", onPress: () => setDraft("typed") })}
        <Menu
          title="Repeat"
          testID="repeat-menu"
          options={OPTIONS}
          value="weekly"
          onSelect={onSelect}
        >
          <Text>Weekly</Text>
        </Menu>
      </Sheet>
    );
  }

  it("叠放子 sheet：父表单不让位、草稿保留；选中即回调一次并关闭子层，取消不回调", async () => {
    const onSelect = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    act(() => renderer.render(<ParentForm onSelect={onSelect} />));
    await act(async () => presentParent());
    const press = async (testID: string) =>
      act(async () =>
        (one(renderer.container, (n) => n.props.testID === testID).props.onPress as () => void)(),
      );
    await press("type");

    await press("repeat-menu");
    expect(nativeSheetFake.sheet("repeat-menu-native-sheet").mounted).toBe(true);
    expect(nativeSheetFake.sheet("parent-form").dismissCalls).toBe(0);

    await act(async () =>
      (
        one(renderer.container, (n) => n.type === "ChoiceSheet").props.onSelect as (
          v: string,
        ) => void
      )("daily"),
    );
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("daily");
    expect(nativeSheetFake.sheet("parent-form").mounted).toBe(true);
    expect(one(renderer.container, (n) => n.props.testID === "draft").props.children).toBe("typed");

    // 再开一次后下拉取消：不回调，父表单仍在
    await press("repeat-menu");
    await act(async () => nativeSheetFake.sheet("repeat-menu-native-sheet").userDismiss());
    expect(onSelect).toHaveBeenCalledOnce();
    expect(nativeSheetFake.sheet("parent-form").mounted).toBe(true);
    act(() => renderer.unmount());
  });
});
