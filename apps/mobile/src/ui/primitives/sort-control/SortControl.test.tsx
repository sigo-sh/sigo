import { act, type ReactElement } from "react";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { SortControl } from "./SortControl";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("@lingui/react", () => ({
  useLingui: () => {
    const translate = (d: string | { message?: string; id: string; values?: object }) => {
      if (typeof d === "string") return d;
      const values = (d.values ?? {}) as Record<string, string>;
      return (d.message ?? d.id).replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");
    };
    return { _: translate, i18n: { _: translate } };
  },
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ foreground: "#TEXT" }),
}));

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

function control(direction: "asc" | "desc", handlers = { label: vi.fn(), flip: vi.fn() }) {
  const renderer = render(
    <SortControl
      testID="list-sort"
      label="PNL (30D)"
      direction={direction}
      onPressLabel={handlers.label}
      onToggleDirection={handlers.flip}
    />,
  );
  return { renderer, handlers };
}

describe("SortControl", () => {
  it("列名触点：可见文案 = 列名，读屏名 = Sort by 列名", () => {
    const { renderer } = control("desc");
    const trigger = byTestID(renderer, "list-sort-trigger");
    expect(trigger.props.accessibilityRole).toBe("button");
    expect(trigger.props.accessibilityLabel).toBe("Sort by PNL (30D)");
    const [text] = trigger.queryAll((el) => el.type === "Text");
    expect(text?.children).toEqual(["PNL (30D)"]);
  });

  it("箭头触点无可见文字：读屏名按方向念 Ascending / Descending，字形随方向", () => {
    const down = byTestID(control("desc").renderer, "list-sort-direction");
    expect(down.props.accessibilityRole).toBe("button");
    expect(down.props.accessibilityLabel).toBe("Descending");
    expect(down.queryAll((el) => el.type === "Ionicons")[0]?.props.name).toBe("arrow-down");

    const up = byTestID(control("asc").renderer, "list-sort-direction");
    expect(up.props.accessibilityLabel).toBe("Ascending");
    expect(up.queryAll((el) => el.type === "Ionicons")[0]?.props.name).toBe("arrow-up");
  });

  it("两个触点各回各的：点列名只开换列，点箭头只翻向", () => {
    const { renderer, handlers } = control("desc");
    act(() => byTestID(renderer, "list-sort-trigger").props.onPress());
    expect(handlers.label).toHaveBeenCalledTimes(1);
    expect(handlers.flip).not.toHaveBeenCalled();
    act(() => byTestID(renderer, "list-sort-direction").props.onPress());
    expect(handlers.flip).toHaveBeenCalledTimes(1);
    expect(handlers.label).toHaveBeenCalledTimes(1);
  });
});
