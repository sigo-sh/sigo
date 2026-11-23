// SIGLA-1677：ContextMenu（长按）——iOS 走 @expo/ui 的 SwiftUI ContextMenu（带 preview、destructive 角色），
// Android 退化成动作列表 ChoiceSheet：长按开本件自持的原生 sheet（SIGLA-1917），选中即关、关闭完成后才回调。
import { act, createElement, type ReactElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { nativeSheetFake } from "../../infra/sheet/nativeSheetFake";
import { ContextMenu } from "./ContextMenu";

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
vi.mock("@expo/ui/swift-ui", () => {
  const slot = (name: string) =>
    function Slot({ children }: { children: ReactNode }) {
      return createElement(name, null, children);
    };
  return {
    Host: "Host",
    RNHostView: "RNHostView",
    Button: "SwiftButton",
    ContextMenu: Object.assign(slot("SwiftContextMenu"), {
      Items: slot("Items"),
      Trigger: slot("Trigger"),
      Preview: slot("Preview"),
    }),
  };
});
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "light" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ background: "#ffffff" }),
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

const ACTIONS = [
  { key: "rename", label: "Rename", systemImage: "pencil" },
  { key: "delete", label: "Delete", systemImage: "trash", tone: "short" },
] as const;

function render({
  onAction = vi.fn(),
  onPress,
  onPressIn,
  preview,
}: {
  onAction?: (key: string) => void;
  onPress?: () => void;
  onPressIn?: () => void;
  preview?: ReactElement;
} = {}) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  roots.push(renderer);
  act(() =>
    renderer.render(
      <ContextMenu
        title="Alpha bot"
        testID="bot-row"
        actions={ACTIONS}
        onAction={onAction}
        onPress={onPress}
        onPressIn={onPressIn}
        preview={preview}
      >
        {createElement("Text", { testID: "row-content" }, "Alpha")}
      </ContextMenu>,
    ),
  );
  return renderer.container;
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

describe("ContextMenu · iOS", () => {
  beforeEach(() => {
    platform.OS = "ios";
  });

  it("内容进 Trigger 槽；动作是系统按钮，tone short 映射成 destructive 角色", () => {
    const container = render();
    const trigger = one(container, (n) => n.type === "Trigger");
    expect(trigger.queryAll((n) => n.props.testID === "row-content")).toHaveLength(1);

    const buttons = container.queryAll((n) => n.type === "SwiftButton");
    expect(buttons.map((n) => [n.props.label, n.props.systemImage, n.props.role])).toEqual([
      ["Rename", "pencil", undefined],
      ["Delete", "trash", "destructive"],
    ]);
  });

  it("撑满容器宽：Host 只纵向贴内容，根量到宽度后显式给 Trigger 里的 RN 内容（列表行整行可长按）", () => {
    const container = render();
    expect(one(container, (n) => n.type === "Host").props.matchContents).toEqual({
      vertical: true,
    });
    const root = one(container, (n) => n.type === "View" && n.props.testID === "bot-row");
    const content = () =>
      one(container, (n) => n.type === "View" && n.props.testID === "bot-row-content");
    expect(content().props.style).toBeUndefined();

    act(() =>
      (root.props.onLayout as (e: unknown) => void)({
        nativeEvent: { layout: { width: 358, height: 64 } },
      }),
    );
    expect(content().props.style).toEqual({ width: 358 });
  });

  it("点动作即回调 key", () => {
    const onAction = vi.fn();
    const container = render({ onAction });
    const del = one(container, (n) => n.type === "SwiftButton" && n.props.label === "Delete");
    act(() => (del.props.onPress as () => void)());
    expect(onAction).toHaveBeenCalledExactlyOnceWith("delete");
  });

  it("preview 只在传入时占 Preview 槽", () => {
    expect(render().queryAll((n) => n.type === "Preview")).toHaveLength(0);
    const container = render({ preview: createElement("View", { testID: "preview-card" }) });
    const slot = one(container, (n) => n.type === "Preview");
    expect(slot.queryAll((n) => n.props.testID === "preview-card")).toHaveLength(1);
  });

  it("onPress 给了才在内容外包一层可点件（短按照常走自己的动作）", () => {
    expect(render().queryAll((n) => n.type === "Pressable")).toHaveLength(0);
    const onPress = vi.fn();
    const container = render({ onPress });
    act(() => (one(container, (n) => n.type === "Pressable").props.onPress as () => void)());
    expect(onPress).toHaveBeenCalledOnce();
  });

  it("按下即回调 onPressIn（意图预取），与短按动作互不影响", () => {
    const onPress = vi.fn();
    const onPressIn = vi.fn();
    const pressable = one(render({ onPress, onPressIn }), (n) => n.type === "Pressable");
    act(() => (pressable.props.onPressIn as () => void)());
    expect(onPressIn).toHaveBeenCalledOnce();
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe("ContextMenu · Android 退化", () => {
  beforeEach(() => {
    platform.OS = "android";
  });

  const row = (container: TestInstance) =>
    one(container, (n) => n.type === "Pressable" && n.props.testID === "bot-row");
  const longPress = async (container: TestInstance) =>
    act(async () => (row(container).props.onLongPress as () => void)());

  it("不渲染 SwiftUI；短按走 onPress，长按呈现动作列表 ChoiceSheet（无选中值）", async () => {
    const onPress = vi.fn();
    const onPressIn = vi.fn();
    const container = render({ onPress, onPressIn });
    expect(container.queryAll((n) => n.type === "Host")).toHaveLength(0);

    act(() => (row(container).props.onPressIn as () => void)());
    act(() => (row(container).props.onPress as () => void)());
    expect(onPressIn).toHaveBeenCalledOnce();
    expect(onPress).toHaveBeenCalledOnce();
    expect(container.queryAll((n) => n.type === "ChoiceSheet")).toHaveLength(0);

    await longPress(container);
    expect(nativeSheetFake.sheet("bot-row-native-sheet").presentCalls).toBe(1);
    const body = one(container, (n) => n.type === "ChoiceSheet");
    expect(body.props.title).toBe("Alpha bot");
    expect(body.props.value).toBeUndefined();
    expect(body.props.options).toEqual([
      { value: "rename", label: "Rename", tone: undefined },
      { value: "delete", label: "Delete", tone: "short" },
    ]);
  });

  it("选动作：先关 sheet，关闭完成后才回调 key 一次", async () => {
    nativeSheetFake.autoSettle = false;
    const onAction = vi.fn();
    const container = render({ onAction });
    await longPress(container);
    const sheet = nativeSheetFake.sheet("bot-row-native-sheet");
    await act(async () => sheet.completePresent());

    await act(async () =>
      (one(container, (n) => n.type === "ChoiceSheet").props.onSelect as (k: string) => void)(
        "delete",
      ),
    );
    expect(sheet.dismissCalls).toBe(1);
    expect(onAction).not.toHaveBeenCalled();
    await act(async () => sheet.completeDismiss());
    expect(onAction).toHaveBeenCalledExactlyOnceWith("delete");
  });

  it("取消不回调", async () => {
    const onAction = vi.fn();
    const container = render({ onAction });
    await longPress(container);
    await act(async () => nativeSheetFake.sheet("bot-row-native-sheet").userDismiss());
    expect(onAction).not.toHaveBeenCalled();
    expect(container.queryAll((n) => n.type === "ChoiceSheet")).toHaveLength(0);
  });
});
