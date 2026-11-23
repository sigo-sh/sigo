import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Toggle } from "./Toggle";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { platform } = vi.hoisted(() => ({
  platform: { OS: "android" as "ios" | "android", Version: "26.5" },
}));

vi.mock("react-native", () => ({ Platform: platform, Pressable: "Pressable", View: "View" }));
vi.mock("@expo/ui/swift-ui", () => ({ Host: "Host", Toggle: "SwiftToggle" }));
vi.mock("@expo/ui/swift-ui/modifiers", () => ({
  accessibilityIdentifier: (id: string) => ({ accessibilityIdentifier: id }),
  accessibilityLabel: (label: string) => ({ accessibilityLabel: label }),
  disabled: (value: boolean) => ({ disabled: value }),
  labelsHidden: () => ({ labelsHidden: true }),
  tint: (color: string) => ({ tint: color }),
}));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));

vi.mock("react-native-reanimated", async () =>
  (await import("../../../../__mocks__/reanimatedMock")).createReanimatedMock(),
);

vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    foreground: "#TEXT",
    primary: "#PRIMARY",
    primaryForeground: "#ON_PRIMARY",
    switchTrackOn: "#TRACK_ON",
    background: "#BG",
    shadow: "#SHADOW",
    switchTrackOff: "#TRACK_OFF",
    switchThumbOff: "#THUMB_OFF",
  }),
}));

const hapticMocks = vi.hoisted(() => ({ hapticSelection: vi.fn() }));

vi.mock("../../../platform/haptics/haptics", () => hapticMocks);

function render(on: boolean, onChange = vi.fn(), disabled = false) {
  hapticMocks.hapticSelection.mockClear();
  const renderer = createRoot();
  act(() =>
    renderer.render(
      <Toggle
        on={on}
        onChange={onChange}
        disabled={disabled}
        accessibilityLabel="Confirm orders"
        testID="pref-confirm"
      />,
    ),
  );
  return { renderer, onChange };
}

function findByTestId(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function swiftToggle(container: TestInstance): TestInstance {
  const matches = container.queryAll((element) => element.type === "SwiftToggle");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

interface ThumbStyle {
  width: number;
  backgroundColor: string;
  transform: [{ translateX: number }];
}

function thumbStyle(container: TestInstance, testID: string): ThumbStyle {
  return findByTestId(container, testID).props.style as ThumbStyle;
}

describe("Toggle · iOS 原生", () => {
  beforeEach(() => {
    platform.OS = "ios";
    platform.Version = "26.5";
  });

  it.each([
    ["26.5", 61, 28],
    ["27.0", 61, 28],
    ["18.0", 51, 31],
  ])("iOS %s 首帧预留完整开关尺寸，不等待原生测量后撑高弹层", async (version, width, height) => {
    platform.Version = version;
    const { renderer } = render(false);
    const host = findByTestId(renderer.container, "pref-confirm");
    expect(host.props.style).toMatchObject({ width, height });
    expect(host.props.matchContents).toBeUndefined();
    await act(async () => renderer.unmount());
  });

  it("走 SwiftUI Toggle：隐藏标签、中性灰 tint（switchTrackOn）、读屏名与开合态锚点挂在开关本体", async () => {
    const { renderer } = render(true);
    const host = findByTestId(renderer.container, "pref-confirm");
    expect(host.type).toBe("Host");
    expect(renderer.container.queryAll((e) => e.type === "Pressable")).toHaveLength(0);

    const swift = swiftToggle(renderer.container);
    expect(swift.props.isOn).toBe(true);
    expect(swift.props.modifiers).toEqual([
      { labelsHidden: true },
      { tint: "#TRACK_ON" },
      { disabled: false },
      { accessibilityLabel: "Confirm orders" },
      { accessibilityIdentifier: "pref-confirm-on" },
    ]);
    await act(async () => renderer.unmount());
  });

  it("系统开关回调新值 → 先派发再按目标态震", async () => {
    const calls: string[] = [];
    const onChange = vi.fn(() => calls.push("change"));
    const { renderer } = render(false, onChange);
    hapticMocks.hapticSelection.mockImplementationOnce(() => calls.push("haptic"));

    act(() => swiftToggle(renderer.container).props.onIsOnChange(true));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(hapticMocks.hapticSelection).toHaveBeenCalledExactlyOnceWith("toggleOn");
    expect(calls).toEqual(["change", "haptic"]);
    await act(async () => renderer.unmount());
  });

  it("disabled 进 SwiftUI disabled 修饰符", async () => {
    const { renderer } = render(false, vi.fn(), true);
    expect(swiftToggle(renderer.container).props.modifiers).toContainEqual({
      disabled: true,
    });
    await act(async () => renderer.unmount());
  });
});

describe("Toggle · Android JS 回退", () => {
  beforeEach(() => {
    platform.OS = "android";
  });

  it("本体是带可访问名称的 switch，开合态进 accessibilityState", async () => {
    const { renderer } = render(true);

    const control = findByTestId(renderer.container, "pref-confirm");
    expect(control.props.accessibilityRole).toBe("switch");
    expect(control.props.accessibilityLabel).toBe("Confirm orders");
    expect(control.props.accessibilityState).toEqual({ checked: true, disabled: false });

    await act(async () => renderer.unmount());
  });

  it("滑块 testID 带开合态后缀——UI flow 靠它断言当前值", async () => {
    const { renderer: onRenderer } = render(true);
    expect(onRenderer.container.queryAll((e) => e.props.testID === "pref-confirm-on")).toHaveLength(
      1,
    );
    await act(async () => onRenderer.unmount());

    const { renderer: offRenderer } = render(false);
    expect(
      offRenderer.container.queryAll((e) => e.props.testID === "pref-confirm-off"),
    ).toHaveLength(1);
    await act(async () => offRenderer.unmount());
  });

  it("点按派发取反值，并按目标态打 toggleOn / toggleOff 触觉", async () => {
    const { renderer: offRenderer, onChange: turnOn } = render(false);
    act(() => findByTestId(offRenderer.container, "pref-confirm").props.onPress());
    expect(turnOn).toHaveBeenCalledExactlyOnceWith(true);
    expect(hapticMocks.hapticSelection).toHaveBeenCalledExactlyOnceWith("toggleOn");
    await act(async () => offRenderer.unmount());

    const { renderer: onRenderer, onChange: turnOff } = render(true);
    act(() => findByTestId(onRenderer.container, "pref-confirm").props.onPress());
    expect(turnOff).toHaveBeenCalledExactlyOnceWith(false);
    expect(hapticMocks.hapticSelection).toHaveBeenCalledExactlyOnceWith("toggleOff");
    await act(async () => onRenderer.unmount());
  });

  it("先派发 onChange 再震——Haptics 偏好开关按切换后的偏好判断", async () => {
    const calls: string[] = [];
    const onChange = vi.fn(() => calls.push("change"));
    const { renderer } = render(true, onChange);
    hapticMocks.hapticSelection.mockImplementationOnce(() => calls.push("haptic"));

    act(() => findByTestId(renderer.container, "pref-confirm").props.onPress());
    expect(calls).toEqual(["change", "haptic"]);

    await act(async () => renderer.unmount());
  });

  it("disabled 时交给 Pressable 拦截，并播报 disabled", async () => {
    const { renderer } = render(false, vi.fn(), true);

    const control = findByTestId(renderer.container, "pref-confirm");
    expect(control.props.disabled).toBe(true);
    expect(control.props.accessibilityState).toEqual({ checked: false, disabled: true });

    await act(async () => renderer.unmount());
  });

  it("开态滑块贴轨道右端、取 primary-foreground；关态贴左端、取关态滑块色", async () => {
    const { renderer: onRenderer } = render(true);
    const onThumb = thumbStyle(onRenderer.container, "pref-confirm-on");
    expect(onThumb.backgroundColor).toBe("#ON_PRIMARY");
    expect(onThumb.transform[0].translateX).toBe(16);
    await act(async () => onRenderer.unmount());

    const { renderer: offRenderer } = render(false);
    const offThumb = thumbStyle(offRenderer.container, "pref-confirm-off");
    expect(offThumb.backgroundColor).toBe("#THUMB_OFF");
    expect(offThumb.transform[0].translateX).toBe(0);
    await act(async () => offRenderer.unmount());
  });

  it("开态滑块右缘恰贴轨道内缘——轨道几何走数值 style，不走会被 rem 换算的 className 刻度", async () => {
    const { renderer } = render(true);
    const thumb = findByTestId(renderer.container, "pref-confirm-on");
    const track = thumb.parent;
    if (track === null) throw new Error("Missing track");
    const trackStyle = track.props.style as { width: number; height: number; padding: number };
    const style = thumb.props.style as ThumbStyle & { height: number };

    expect(track.props.className ?? "").not.toMatch(/\b[whp]-\d/);
    expect(style.transform[0].translateX + style.width).toBe(
      trackStyle.width - trackStyle.padding * 2,
    );
    expect(style.height).toBe(trackStyle.height - trackStyle.padding * 2);

    await act(async () => renderer.unmount());
  });

  it("按住时滑块向轨道中间拉长（iOS 手感），松手回原宽；开态拉长时右缘不动", async () => {
    const { renderer } = render(true);
    const control = findByTestId(renderer.container, "pref-confirm");

    act(() => control.props.onPressIn());
    const pressed = thumbStyle(renderer.container, "pref-confirm-on");
    expect(pressed.width).toBeGreaterThan(20);
    expect(pressed.transform[0].translateX + pressed.width).toBe(36);

    act(() => control.props.onPressOut());
    const released = thumbStyle(renderer.container, "pref-confirm-on");
    expect(released.width).toBe(20);
    expect(released.transform[0].translateX + released.width).toBe(36);

    await act(async () => renderer.unmount());
  });

  it("按住中途被置为 disabled 时滑块不卡在拉长态", async () => {
    const onChange = vi.fn();
    const { renderer } = render(false, onChange);
    act(() => findByTestId(renderer.container, "pref-confirm").props.onPressIn());
    act(() =>
      renderer.render(
        <Toggle
          on={false}
          onChange={onChange}
          disabled
          accessibilityLabel="Confirm orders"
          testID="pref-confirm"
        />,
      ),
    );

    expect(thumbStyle(renderer.container, "pref-confirm-off").width).toBe(20);

    await act(async () => renderer.unmount());
  });
});
