// SIGLA-1677：TimePicker——iOS 原生 compact `UIDatePicker`（time），Android 退化成「时间胶囊 + 系统对话框」。
import { act, createElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TimePicker } from "./TimePicker";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { platform, openAndroidMock } = vi.hoisted(() => ({
  platform: { OS: "ios" as "ios" | "android" },
  openAndroidMock: vi.fn(),
}));

vi.mock("react-native", () => ({
  Platform: platform,
  Pressable: "Pressable",
  Text: "Text",
}));
vi.mock("@react-native-community/datetimepicker", () => ({
  default: (props: Record<string, unknown>) => createElement("RNDateTimePicker", props),
  DateTimePickerAndroid: { open: openAndroidMock },
}));
vi.mock("@lingui/react", () => ({ useLingui: () => ({ i18n: { locale: "en-US" } }) }));
vi.mock("../../../platform/theme/themeState", () => ({ useResolvedTheme: () => "dark" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#00FF00" }),
}));

// 本地时区 09:30——断言只看时分，与跑测机器时区无关
const NINE_THIRTY = new Date(2026, 9, 26, 9, 30);
const TEN_FIFTEEN = new Date(2026, 9, 26, 10, 15);

function render(onChange: (date: Date) => void = vi.fn()) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() =>
    renderer.render(
      <TimePicker
        value={NINE_THIRTY}
        onChange={onChange}
        accessibilityLabel="Run time"
        testID="run-time"
        minuteInterval={15}
      />,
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

beforeEach(() => openAndroidMock.mockClear());

describe("TimePicker · iOS", () => {
  beforeEach(() => {
    platform.OS = "ios";
  });

  it("渲染 compact 时间选择器，跟 App 主题档与强调色", () => {
    const picker = one(render(), (n) => n.type === "RNDateTimePicker");
    expect(picker.props).toMatchObject({
      value: NINE_THIRTY,
      mode: "time",
      display: "compact",
      themeVariant: "dark",
      accentColor: "#00FF00",
      minuteInterval: 15,
      accessibilityLabel: "Run time",
      testID: "run-time",
    });
  });

  it("选定新时间即回调", () => {
    const onChange = vi.fn();
    const picker = one(render(onChange), (n) => n.type === "RNDateTimePicker");
    act(() => (picker.props.onValueChange as (e: unknown, d: Date) => void)({}, TEN_FIFTEEN));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(TEN_FIFTEEN);
  });
});

describe("TimePicker · Android 退化", () => {
  beforeEach(() => {
    platform.OS = "android";
  });

  it("不挂内联选择器，胶囊显示当前时分", () => {
    const container = render();
    expect(container.queryAll((n) => n.type === "RNDateTimePicker")).toHaveLength(0);
    const pill = one(container, (n) => n.props.testID === "run-time");
    expect(pill.props.accessibilityRole).toBe("button");
    expect(pill.props.accessibilityLabel).toBe("Run time");
    expect(one(pill, (n) => n.type === "Text").props.children).toMatch(/^9:30\sAM$/);
  });

  it("点胶囊开系统时间对话框，选定即回调", () => {
    const onChange = vi.fn();
    const container = render(onChange);
    act(() => (one(container, (n) => n.props.testID === "run-time").props.onPress as () => void)());

    expect(openAndroidMock).toHaveBeenCalledOnce();
    const args = openAndroidMock.mock.calls[0]?.[0] as {
      value: Date;
      mode: string;
      minuteInterval: number;
      onValueChange: (e: unknown, d: Date) => void;
    };
    // 对话框的 12 / 24 制跟胶囊同源（App locale），不留给设备设置——否则胶囊 "9:30 AM"、对话框 24 制
    expect(args).toMatchObject({
      value: NINE_THIRTY,
      mode: "time",
      minuteInterval: 15,
      is24Hour: false,
    });
    args.onValueChange({}, TEN_FIFTEEN);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(TEN_FIFTEEN);
  });
});
