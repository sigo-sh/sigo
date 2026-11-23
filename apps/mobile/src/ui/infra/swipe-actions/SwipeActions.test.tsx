// 列表行左滑动作（SIGLA-1680，稿 `mobile-bot` swiped）：右侧露出等宽动作键（图标 + 文字，tone 底色），点键先收回再回调。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SwipeActions } from "./SwipeActions";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({ close: vi.fn() }));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock({
    sharedValue: "writable",
  }),
);
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ onFill: "#fff" }),
}));
// 手势底座替身：直接把右侧动作渲染出来，并把 swipeable 的 close 交给它
vi.mock("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  default: function Swipeable({
    renderRightActions,
    renderLeftActions,
    children,
    testID,
  }: {
    renderRightActions: (p: unknown, t: unknown, m: { close: () => void }) => ReactNode;
    renderLeftActions?: (p: unknown, t: unknown, m: { close: () => void }) => ReactNode;
    children: ReactNode;
    testID?: string;
  }) {
    return createElement(
      "Swipeable",
      { testID },
      renderLeftActions?.({ value: 1 }, { value: 0 }, { close: mocks.close }),
      renderRightActions({ value: 1 }, { value: 0 }, { close: mocks.close }),
      children,
    );
  },
}));

function render(onMute = vi.fn(), onDelete = vi.fn(), onReply = vi.fn()) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <SwipeActions
        testID="row"
        leadingActions={[
          {
            key: "reply",
            label: "Reply",
            icon: "arrow-undo-outline",
            tone: "info",
            onPress: onReply,
          },
        ]}
        actions={[
          {
            key: "mute",
            label: "Mute",
            icon: "notifications-off-outline",
            tone: "info",
            onPress: onMute,
          },
          {
            key: "delete",
            label: "Delete",
            icon: "trash-outline",
            tone: "short",
            onPress: onDelete,
          },
        ]}
      >
        {createElement("Text", { testID: "content" }, "Alpha")}
      </SwipeActions>,
    ),
  );
  return renderer.container;
}

function byTestID(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((node) => node.props["testID"] === testID);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

beforeEach(() => {
  mocks.close.mockReset();
});

describe("SwipeActions", () => {
  it("内容照常渲染，右侧每个动作一个带读屏名的键，tone 定底色", () => {
    const container = render();
    byTestID(container, "content");
    const mute = byTestID(container, "row-mute");
    const remove = byTestID(container, "row-delete");
    expect(mute.props["accessibilityLabel"]).toBe("Mute");
    expect(mute.props["className"]).toContain("bg-info");
    expect(remove.props["className"]).toContain("bg-short");
  });

  it("右滑（leadingActions）也在右侧渲染，点键收回并回调", () => {
    const onReply = vi.fn();
    const container = render(vi.fn(), vi.fn(), onReply);
    act(() => (byTestID(container, "row-reply").props["onPress"] as () => void)());
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(onReply).toHaveBeenCalledTimes(1);
  });

  it("点键先收回行再回调对应动作", () => {
    const onMute = vi.fn();
    const onDelete = vi.fn();
    const container = render(onMute, onDelete);
    act(() => (byTestID(container, "row-delete").props["onPress"] as () => void)());
    expect(mocks.close).toHaveBeenCalledTimes(1);
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onMute).not.toHaveBeenCalled();
  });
});
