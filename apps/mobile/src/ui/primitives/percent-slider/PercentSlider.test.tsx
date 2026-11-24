// PercentSlider 公开接口：受控值落到轨道 / 手柄，拖拽与点按把整数百分比交回 onChange。
import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PercentSlider } from "./PercentSlider.tsx";

type GestureEvent = { readonly x: number };
type GestureCallback = (event: GestureEvent, success?: boolean) => void;

const gestureMocks = vi.hoisted(() => ({
  begin: undefined as GestureCallback | undefined,
  update: undefined as GestureCallback | undefined,
  end: undefined as GestureCallback | undefined,
  finalize: undefined as GestureCallback | undefined,
  tapEnd: undefined as GestureCallback | undefined,
}));

vi.mock("react-native", () => ({ View: "View" }));
vi.mock("react-native-gesture-handler", () => {
  const pan = {
    onBegin(callback: GestureCallback) {
      gestureMocks.begin = callback;
      return pan;
    },
    onUpdate(callback: GestureCallback) {
      gestureMocks.update = callback;
      return pan;
    },
    onEnd(callback: GestureCallback) {
      gestureMocks.end = callback;
      return pan;
    },
    onFinalize(callback: GestureCallback) {
      gestureMocks.finalize = callback;
      return pan;
    },
  };
  const tap = {
    onEnd(callback: GestureCallback) {
      gestureMocks.tapEnd = callback;
      return tap;
    },
  };
  return {
    Gesture: { Pan: () => pan, Tap: () => tap, Race: (...parts: unknown[]) => parts },
    GestureDetector: ({ children }: { readonly children: ReactElement }) => children,
  };
});
vi.mock("react-native-reanimated", () => ({
  default: { View: "AnimatedView" },
  useSharedValue: (initial: number) => ({ value: initial }),
  // 读取时实时向 shared value 取样式（等价于 Reanimated 在 UI 线程里重算）。
  useAnimatedStyle: (factory: () => Record<string, unknown>) => ({
    get width() {
      return factory().width;
    },
    get left() {
      return factory().left;
    },
    get backgroundColor() {
      return factory().backgroundColor;
    },
  }),
  runOnJS: (callback: (...args: unknown[]) => unknown) => callback,
}));
vi.mock("../../../platform/theme/useThemeColors.ts", () => ({
  useThemeColors: () => ({ foreground: "#FILL", border: "#BORDER" }),
}));

function byTestID(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function render(value: number, onChange = vi.fn()) {
  const renderer = createRoot();
  act(() => renderer.render(<PercentSlider value={value} onChange={onChange} />));
  act(() =>
    byTestID(renderer.container, "percent-slider-track").props.onLayout({
      nativeEvent: { layout: { width: 200 } },
    }),
  );
  return renderer;
}

function styleAt(container: TestInstance, testID: string): Record<string, unknown> {
  const style = byTestID(container, testID).props.style;
  const entries = (Array.isArray(style) ? style : [style]) as Record<string, unknown>[];
  return Object.assign({}, ...entries);
}

beforeEach(() => {
  gestureMocks.begin = undefined;
  gestureMocks.update = undefined;
  gestureMocks.end = undefined;
  gestureMocks.finalize = undefined;
  gestureMocks.tapEnd = undefined;
});

describe("PercentSlider", () => {
  it("受控值落到填充与手柄，轨道对读屏报 adjustable", async () => {
    const renderer = render(40);
    expect(styleAt(renderer.container, "percent-slider-fill").width).toBe("40%");
    expect(styleAt(renderer.container, "percent-slider-handle").left).toBe("40%");
    expect(byTestID(renderer.container, "percent-slider-track").props.accessibilityRole).toBe(
      "adjustable",
    );
    expect(byTestID(renderer.container, "percent-slider-track").props.accessibilityValue).toEqual({
      min: 0,
      max: 100,
      now: 40,
    });
    await act(async () => renderer.unmount());
  });

  it("拖拽按整数百分比实时提交，松手不重复提交同一个值", async () => {
    const onChange = vi.fn();
    const renderer = render(0, onChange);

    act(() => gestureMocks.begin?.({ x: 0 }));
    act(() => gestureMocks.update?.({ x: 60 }));
    expect(onChange).toHaveBeenLastCalledWith(30);
    expect(styleAt(renderer.container, "percent-slider-fill").width).toBe("30%");

    act(() => gestureMocks.end?.({ x: 60 }, true));
    act(() => gestureMocks.finalize?.({ x: 60 }, true));
    expect(onChange.mock.calls.map((call) => call[0])).toEqual([30]);

    await act(async () => renderer.unmount());
  });

  it("点轨道跳档并对齐最近档位", async () => {
    const onChange = vi.fn();
    const renderer = render(0, onChange);

    act(() => gestureMocks.tapEnd?.({ x: 48 }, true)); // 24% → 吸附 25
    expect(onChange).toHaveBeenCalledExactlyOnceWith(25);
    expect(styleAt(renderer.container, "percent-slider-fill").width).toBe("25%");

    await act(async () => renderer.unmount());
  });

  it("编辑被拒绝（返回 false）时视觉回到受控值", async () => {
    const onChange = vi.fn(() => false);
    const renderer = render(20, onChange);

    act(() => gestureMocks.tapEnd?.({ x: 200 }, true));
    expect(onChange).toHaveBeenCalledWith(100);
    expect(styleAt(renderer.container, "percent-slider-fill").width).toBe("20%");

    await act(async () => renderer.unmount());
  });
});
