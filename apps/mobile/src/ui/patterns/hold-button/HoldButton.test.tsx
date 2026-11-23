import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { HoldButton } from "./HoldButton";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ onFill: "#ON_FILL", primaryForeground: "#ON_PRIMARY" }),
}));

function render(node: ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container;
}

function button(container: TestInstance): TestInstance {
  const [match] = container.queryAll((el) => el.props.accessibilityRole === "button");
  if (match === undefined) throw new Error("Missing button");
  return match;
}

const noop = () => undefined;

describe("HoldButton", () => {
  it("按下 / 松手分别回调 onHoldStart / onHoldEnd，进度层按 progress 铺宽", () => {
    const onHoldStart = vi.fn();
    const onHoldEnd = vi.fn();
    const container = render(
      <HoldButton testID="hold" progress={0.5} onHoldStart={onHoldStart} onHoldEnd={onHoldEnd}>
        Hold to confirm
      </HoldButton>,
    );

    act(() => button(container).props.onPressIn());
    act(() => button(container).props.onPressOut());
    expect(onHoldStart).toHaveBeenCalledOnce();
    expect(onHoldEnd).toHaveBeenCalledOnce();
    const [progress] = container.queryAll((el) => el.props.testID === "hold-progress");
    expect(progress?.props.style).toMatchObject({ width: "50%" });
  });

  it("裁切只落在进度层：外层不 overflow-hidden，Button 的 hitSlop 才能补到 44", () => {
    const container = render(
      <HoldButton testID="hold" size="small" progress={0.5} onHoldStart={noop} onHoldEnd={noop}>
        Hold
      </HoldButton>,
    );

    // iOS / Android 都不把触摸派给父 View 裁切范围外的子件：外层一裁，命中区就缩回视觉高 28
    const [root] = container.children as TestInstance[];
    expect(root?.props.className).not.toContain("overflow-hidden");
    expect(button(container).props.hitSlop).toMatchObject({ top: 8, bottom: 8 });
    const [clip] = container.queryAll((el) => el.props.testID === "hold-progress-clip");
    expect(clip?.props.className).toContain("overflow-hidden");
    expect(clip?.props.pointerEvents).toBe("none");
    expect(clip?.props.style).toMatchObject({ borderRadius: 14 });
  });

  it("loading：转圈色随 variant、按不动、读屏报 busy，进度层收起", () => {
    const container = render(
      <HoldButton
        testID="hold"
        variant="sell"
        loading
        progress={1}
        onHoldStart={noop}
        onHoldEnd={noop}
      >
        Hold to Market Close
      </HoldButton>,
    );

    const [spinner] = container.queryAll((el) => el.type === "ActivityIndicator");
    expect(spinner?.props.color).toBe("#ON_FILL");
    expect(button(container).props.disabled).toBe(true);
    expect(button(container).props.accessibilityState).toMatchObject({ busy: true });
    expect(container.queryAll((el) => el.props.testID === "hold-progress")).toHaveLength(0);
  });
});
