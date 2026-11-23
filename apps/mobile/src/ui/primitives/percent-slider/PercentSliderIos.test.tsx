// SIGLA-1689：PercentSlider iOS 分支——SwiftUI Slider + RN 档位点；跨档触觉在 JS 侧带 lastNotch 去重。
import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PercentSlider } from "./PercentSlider";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, View: "View" }));
vi.mock("react-native-gesture-handler", () => ({
  Gesture: {},
  GestureDetector: "GestureDetector",
}));
vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);
vi.mock("react-native-worklets", () => ({ scheduleOnUI: vi.fn() }));
vi.mock("@expo/ui/swift-ui", () => ({ Host: "Host", Slider: "SwiftSlider" }));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({ tint: (color: string) => ({ tint: color }) }));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ border: "border", foreground: "foreground" }),
}));

const hapticMocks = vi.hoisted(() => ({ hapticSelection: vi.fn() }));

vi.mock("../../../platform/haptics/haptics", () => hapticMocks);

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

beforeEach(() => {
  hapticMocks.hapticSelection.mockClear();
});

describe("PercentSlider · iOS 原生", () => {
  async function renderNative(value: number, onChange: (value: number) => boolean | void) {
    const renderer = createRoot();
    await act(async () =>
      renderer.render(<PercentSlider value={value} onChange={onChange} color="#LONG" />),
    );
    const slider = () => renderer.container.queryAll((el) => el.type === "SwiftSlider")[0];
    return { renderer, slider };
  }

  it("原生测量回传前已占满滑块高度，不能从零撑高父弹层", async () => {
    const { renderer } = await renderNative(50, vi.fn());
    const host = renderer.container.queryAll((el) => el.type === "Host")[0];
    expect(host?.props.style?.height).toBeGreaterThan(0);
    expect(host?.props.matchContents).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("走 SwiftUI Slider：0–100 步长 1，受控值与填充色 tint；五个档位点按受控值着色", async () => {
    const { renderer, slider } = await renderNative(50, vi.fn());
    expect(slider()?.props).toMatchObject({
      value: 50,
      min: 0,
      max: 100,
      step: 1,
      modifiers: [{ tint: "#LONG" }],
    });
    const notchColors = [0, 25, 50, 75, 100].map(
      (t) =>
        (
          findByTestId(renderer.container, `percent-slider-notch-${t}`).props.style as {
            backgroundColor: string;
          }
        ).backgroundColor,
    );
    expect(notchColors).toEqual(["#LONG", "#LONG", "#LONG", "border", "border"]);
    await act(async () => renderer.unmount());
  });

  it("拖动逐整数点提交、同点多帧只提交一次；跨档触觉只在进档时震（0→100 逐帧仅 4 次）", async () => {
    const onChange = vi.fn();
    const { renderer, slider } = await renderNative(0, onChange);
    act(() => slider()?.props.onEditingChanged(true));
    for (let frame = 0; frame <= 200; frame += 1) {
      act(() => slider()?.props.onValueChange(frame / 2));
    }
    act(() => slider()?.props.onEditingChanged(false));

    const committed = onChange.mock.calls.map((call) => call[0] as number);
    expect(new Set(committed).size).toBe(committed.length);
    expect(committed.at(-1)).toBe(100);
    expect(committed).not.toContain(0);
    expect(hapticMocks.hapticSelection).toHaveBeenCalledTimes(4);
    await act(async () => renderer.unmount());
  });

  it("回流值与手指处不同（截断 / 钳制）：松手后重挂系统滑块对齐受控值", async () => {
    const onChange = vi.fn();
    const { renderer, slider } = await renderNative(10, onChange);
    act(() => slider()?.props.onEditingChanged(true));
    act(() => slider()?.props.onValueChange(43));
    // 父层接受了 43，但回流的受控值被 lot 截断成 40
    await act(async () =>
      renderer.render(<PercentSlider value={40} onChange={onChange} color="#LONG" />),
    );
    const hostBefore = renderer.container.queryAll((el) => el.type === "Host")[0];
    act(() => slider()?.props.onEditingChanged(false));

    expect(renderer.container.queryAll((el) => el.type === "Host")[0]).not.toBe(hostBefore);
    expect(slider()?.props.value).toBe(40);
    await act(async () => renderer.unmount());
  });

  it("回流值等于提交值：松手不重挂", async () => {
    const onChange = vi.fn();
    const { renderer, slider } = await renderNative(10, onChange);
    act(() => slider()?.props.onEditingChanged(true));
    act(() => slider()?.props.onValueChange(43));
    await act(async () =>
      renderer.render(<PercentSlider value={43} onChange={onChange} color="#LONG" />),
    );
    const hostBefore = renderer.container.queryAll((el) => el.type === "Host")[0];
    act(() => slider()?.props.onEditingChanged(false));

    expect(renderer.container.queryAll((el) => el.type === "Host")[0]).toBe(hostBefore);
    await act(async () => renderer.unmount());
  });

  it("提交被拒：松手后重挂系统滑块回到受控值", async () => {
    const { renderer, slider } = await renderNative(10, () => false);
    const hostBefore = renderer.container.queryAll((el) => el.type === "Host")[0];
    act(() => slider()?.props.onEditingChanged(true));
    act(() => slider()?.props.onValueChange(60));
    act(() => slider()?.props.onEditingChanged(false));

    const hostAfter = renderer.container.queryAll((el) => el.type === "Host")[0];
    expect(hostAfter).not.toBe(hostBefore);
    expect(slider()?.props.value).toBe(10);
    await act(async () => renderer.unmount());
  });
});
