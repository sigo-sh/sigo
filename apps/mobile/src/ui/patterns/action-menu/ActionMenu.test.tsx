// SIGLA-1955：ActionMenu——iOS 走 SwiftUI Menu + Button(systemImage)，选哪项触发哪项；Android 退化成动作列表 sheet。
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActionMenu } from "./ActionMenu";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/ui/swift-ui", () => ({
  Host: "Host",
  RNHostView: "RNHostView",
  Button: "SwiftButton",
  Menu: ({ label, children }: { label: ReactNode; children: ReactNode }) =>
    createElement("SwiftMenu", {}, label, children),
}));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({
  accessibilityIdentifier: (id: string) => ({ accessibilityIdentifier: id }),
  accessibilityLabel: (label: string) => ({ accessibilityLabel: label }),
}));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ info: "#INFO", background: "#ffffff" }),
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
vi.mock("../choice-sheet/ChoiceSheet", () => ({
  ChoiceSheet: (props: Record<string, unknown>) => createElement("ChoiceSheet", props),
}));

afterEach(() => vi.clearAllMocks());

describe("ActionMenu（iOS）", () => {
  it("每个动作一个 SwiftUI Button，带 SF Symbol；点哪个回调哪个 key", async () => {
    const onAction = vi.fn();
    const renderer = createRoot();
    await act(async () =>
      renderer.render(
        <ActionMenu
          testID="menu"
          title="New"
          actions={[
            { key: "a", label: "Alpha", systemImage: "plus" },
            { key: "b", label: "Beta", systemImage: "sparkles" },
          ]}
          onAction={onAction}
        >
          {createElement("View")}
        </ActionMenu>,
      ),
    );
    const buttons = renderer.container.queryAll((node) => node.type === "SwiftButton");
    expect(buttons.map((node) => node.props["label"])).toEqual(["Alpha", "Beta"]);
    expect(buttons.map((node) => node.props["systemImage"])).toEqual(["plus", "sparkles"]);
    (buttons[1]?.props["onPress"] as () => void)();
    expect(onAction).toHaveBeenCalledWith("b");
    await act(async () => renderer.unmount());
  });
});
