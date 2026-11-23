// TIF sheet body：列序照稿（GTC / ALO / IOC）、testID 落 kebab、选中态与回调透传。
// 行本身的形态归 `ui/patterns/choice-sheet/ChoiceSheet.test.tsx`，本文件只断言档位装配。
import { act, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { TifSheet } from "./TifSheet";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", async () => {
  const { createElement: create } = await import("react");
  return {
    Pressable: (props: Record<string, unknown>) => create("Pressable", props),
    Text: "Text",
    View: "View",
  };
});
// Lingui v5 的 macro `useLingui` 会被编译成 core 的 `useLingui()` + `_(descriptor)`，替身要出 `_`。
vi.mock("@lingui/react", () => ({
  useLingui: () => {
    const i18n = {
      _: (descriptor: string | { readonly message?: string; readonly id?: string }) =>
        typeof descriptor === "string" ? descriptor : (descriptor.message ?? descriptor.id ?? ""),
    };
    return { ...i18n, i18n };
  },
}));
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ t: (value: TemplateStringsArray) => value.join("") }),
}));
vi.mock("../../ui", async () => ({
  ChoiceSheet: (await import("../../ui/testing")).ChoiceSheetFake,
}));

function render(onSelect: (tif: string) => void) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(
    () =>
      renderer.render(
        <TifSheet value="Gtc" onSelect={onSelect} testID="order-time-in-force" />,
      ) as unknown as ReactNode,
  );
  return renderer.container;
}

function options(container: TestInstance): TestInstance[] {
  return container.queryAll(
    (element) =>
      typeof element.props.testID === "string" &&
      element.props.testID.startsWith("order-time-in-force-") &&
      element.props.testID !== "order-time-in-force-sheet",
  );
}

describe("TifSheet", () => {
  it("列序照稿 GTC / ALO / IOC，testID 落 kebab", () => {
    const container = render(vi.fn());

    expect(options(container).map((option) => option.props.testID)).toEqual([
      "order-time-in-force-gtc",
      "order-time-in-force-alo",
      "order-time-in-force-ioc",
    ]);
    expect(options(container).map((option) => option.props.accessibilityLabel)).toEqual([
      "GTC",
      "ALO",
      "IOC",
    ]);
  });

  it("每档带说明句，当前档选中", () => {
    const container = render(vi.fn());
    const [gtc, alo] = options(container);

    expect(gtc?.props.accessibilityState).toEqual({ selected: true });
    expect(alo?.props.accessibilityState).toEqual({ selected: false });
    expect(gtc?.props.accessibilityHint).toBe(
      "Good till canceled — rests on the book until filled or canceled",
    );
    expect(alo?.props.accessibilityHint).toBe("Add liquidity only — post only, never takes");
  });

  it("点某档回调协议档位词汇（不是展示标签）", () => {
    const onSelect = vi.fn();
    const container = render(onSelect);

    act(() => {
      const [, alo] = options(container);
      (alo?.props.onPress as () => void)();
    });

    expect(onSelect).toHaveBeenCalledExactlyOnceWith("Alo");
  });
});
