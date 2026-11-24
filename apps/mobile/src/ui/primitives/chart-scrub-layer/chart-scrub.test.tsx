import { act, type ReactElement } from "react";
import { TextInput } from "react-native";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";
import type { SharedValue } from "react-native-reanimated";

import {
  ScrubCrosshair,
  ScrubDot,
  ScrubReadout,
  ScrubTimestamp,
  type ScrubTrack,
} from "./ChartScrubLayer";
import { NO_HIT } from "./chartScrubMath";
import { useChartScrubGesture } from "./useChartScrubGesture";

const gesture = vi.hoisted(() => ({
  onStart: undefined as ((event: { x: number }) => void) | undefined,
  onUpdate: undefined as ((event: { x: number }) => void) | undefined,
  onFinalize: undefined as (() => void) | undefined,
}));

vi.mock("react-native", () => ({ TextInput: "TextInput", View: "View" }));
vi.mock("react-native-svg", () => ({ Circle: "Circle", Line: "Line" }));
vi.mock("react-native-gesture-handler", () => ({
  Gesture: {
    Pan: () => {
      const builder = {
        activeOffsetX: () => builder,
        failOffsetY: () => builder,
        onStart: (handler: (event: { x: number }) => void) => {
          gesture.onStart = handler;
          return builder;
        },
        onUpdate: (handler: (event: { x: number }) => void) => {
          gesture.onUpdate = handler;
          return builder;
        },
        onFinalize: (handler: () => void) => {
          gesture.onFinalize = handler;
          return builder;
        },
      };
      return builder;
    },
  },
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: "AnimatedView", createAnimatedComponent: (component: unknown) => component },
  useAnimatedProps: (read: () => object) => ({ read }),
  useAnimatedStyle: (read: () => object) => ({ read }),
  useSharedValue: <T,>(value: T) => ({
    value,
    get: () => value,
    set: (next: T) => (value = next),
    addListener: () => undefined,
    removeListener: () => undefined,
    modify: () => undefined,
  }),
}));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ card: "#CARD" }),
}));

const points = [
  { x: 0, y: 40 },
  { x: 50, y: 20 },
  { x: 100, y: 30 },
];
const index = { value: 1 } as unknown as ScrubTrack["index"];
const track: ScrubTrack = { index, points };

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function byType(renderer: Root, type: string): TestInstance {
  const [match] = renderer.container.queryAll((element) => element.type === type);
  if (match === undefined) throw new Error(`Missing ${type}`);
  return match;
}

describe("ScrubCrosshair / ScrubDot", () => {
  it("命中后十字线贴锚点 x、交点取对应 y；未命中隐藏", () => {
    const crosshair = render(
      <ScrubCrosshair track={track} top={0} bottom={50} color="#fff" />,
    );
    expect(byType(crosshair, "Line").props.animatedProps.read()).toEqual({
      opacity: 1,
      x1: 50,
      x2: 50,
    });

    const dot = render(<ScrubDot track={track} r={3} color="#fff" />);
    expect(byType(dot, "Circle").props.animatedProps.read()).toEqual({
      opacity: 1,
      cx: 50,
      cy: 20,
    });

    const missed = render(
      <ScrubCrosshair
        track={{ index: { value: NO_HIT } as unknown as ScrubTrack["index"], points }}
        top={0}
        bottom={50}
        color="#fff"
      />,
    );
    expect(byType(missed, "Line").props.animatedProps.read()).toEqual({
      opacity: 0,
      x1: 0,
      x2: 0,
    });
  });
});

describe("ScrubReadout / ScrubTimestamp", () => {
  it("读数按索引取表、fallback 兜底", () => {
    const readout = render(
      <ScrubReadout index={index} values={["一", "二"]} fallback="—" className="w-10" />,
    );
    expect(byType(readout, "TextInput").props.animatedProps.read()).toEqual({ text: "二" });
    expect(byType(readout, "TextInput").props.defaultValue).toBe("—");
    expect(byType(readout, "TextInput").props.editable).toBe(false);
  });

  it("时间戳本体跟锚点位移，并夹在绘图区内", () => {
    const renderer = render(
      <ScrubTimestamp
        track={track}
        timestamps={["9:00", "10:00"]}
        plotWidth={100}
        className="w-12"
      />,
    );
    const [wrapper] = renderer.container.queryAll(
      (element) => element.type === "AnimatedView" && element.props.onLayout !== undefined,
    );
    if (wrapper === undefined) throw new Error("Missing timestamp wrapper");
    act(() =>
      (wrapper.props.onLayout as (event: unknown) => void)({
        nativeEvent: { layout: { width: 20 } },
      }),
    );
    const style = (wrapper.props.style as { read?: () => object }[])[1];
    expect(style?.read?.()).toEqual({ opacity: 1, transform: [{ translateX: 40 }] });
  });
});

describe("useChartScrubGesture", () => {
  function Probe({ index }: { readonly index: SharedValue<number> }) {
    useChartScrubGesture({
      index,
      points,
      plotWidth: 100,
    });
    return (
      <TextInput testID="probe" value={String(index.value)} onChangeText={() => undefined} />
    );
  }

  it("start / update 写命中索引，finalize 归 NO_HIT", () => {
    const shared = { value: NO_HIT } as unknown as SharedValue<number>;
    render(<Probe index={shared} />);
    expect(gesture.onStart).toBeDefined();
    act(() => gesture.onStart?.({ x: -10 }));
    expect(shared.value).toBe(0);
    act(() => gesture.onUpdate?.({ x: 50 }));
    expect(shared.value).toBe(1);
    act(() => gesture.onFinalize?.());
    expect(shared.value).toBe(NO_HIT);
  });
});
