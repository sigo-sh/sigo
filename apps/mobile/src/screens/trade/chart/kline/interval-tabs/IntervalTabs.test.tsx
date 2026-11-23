import { act } from "react";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { nativeSheetFake } from "../../../../../ui/testing";
import {
  DEFAULT_INTERVAL,
  KLINE_INTERVALS,
  OVERFLOW_KLINE_INTERVALS,
  PRIMARY_KLINE_INTERVALS,
} from "../intervals";
import { IntervalMoreSheet } from "./IntervalMoreSheet";
import { IntervalTabs } from "./IntervalTabs";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Keyboard: { dismiss: () => undefined },
  Platform: { OS: "ios" },
  Pressable: "Pressable",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));
vi.mock("../../../../../ui", async () => ({
  Icon: "Ionicons",
  ...(await vi.importActual("../../../../../ui/primitives/pill-tabs/PillTabs")),
  ...(await vi.importActual("../../../../../ui/infra/sheet/Sheet")),
  ...(await vi.importActual("../../../../../ui/infra/sheet/useSheet")),
  SheetHeader: "SheetHeader",
}));
vi.mock("../../../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#ACCENT", mutedForeground: "#TEXT2", text3: "#TEXT3" }),
}));

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });

const EXPECTED_INTERVALS = [
  { label: "1m", display: "1m", res: "1" },
  { label: "3m", display: "3m", res: "3" },
  { label: "5m", display: "5m", res: "5" },
  { label: "15m", display: "15m", res: "15" },
  { label: "30m", display: "30m", res: "30" },
  { label: "1h", display: "1H", res: "60" },
  { label: "2h", display: "2H", res: "120" },
  { label: "4h", display: "4H", res: "240" },
  { label: "8h", display: "8H", res: "480" },
  { label: "12h", display: "12H", res: "720" },
  { label: "1d", display: "1D", res: "1D" },
  { label: "3d", display: "3D", res: "3D" },
  { label: "1w", display: "1W", res: "1W" },
  { label: "1M", display: "1M", res: "1M" },
] as const;

function renderTabs(value: string, onChange = vi.fn()) {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  return { renderer, onChange, value };
}

function byTestID(container: TestInstance, testID: string): TestInstance {
  const matches = container.queryAll((element) => element.props.testID === testID);
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing testID: ${testID}`);
  return match;
}

function getByRole(container: TestInstance, role: string, label: string): TestInstance {
  const matches = container.queryAll(
    (element) =>
      element.props.accessibilityRole === role && element.props.accessibilityLabel === label,
  );
  expect(matches).toHaveLength(1);
  const match = matches[0];
  if (match === undefined) throw new Error(`Missing ${role}: ${label}`);
  return match;
}

describe("intervals", () => {
  it("从共享 TV resolution 真相源派生完整 14 档，显示写法按稿大写时段单位", () => {
    expect(KLINE_INTERVALS).toEqual(EXPECTED_INTERVALS);
    expect(DEFAULT_INTERVAL).toBe("15");
  });

  it("稿的五档常驻，其余九档归 More，两者不重不漏", () => {
    expect(PRIMARY_KLINE_INTERVALS.map((interval) => interval.display)).toEqual([
      "5m",
      "15m",
      "1H",
      "4H",
      "1D",
    ]);
    expect(OVERFLOW_KLINE_INTERVALS.map((interval) => interval.label)).toEqual([
      "1m",
      "3m",
      "30m",
      "2h",
      "8h",
      "12h",
      "3d",
      "1w",
      "1M",
    ]);
    expect(PRIMARY_KLINE_INTERVALS.length + OVERFLOW_KLINE_INTERVALS.length).toBe(
      KLINE_INTERVALS.length,
    );
  });
});

describe("IntervalTabs", () => {
  it("周期条只摆稿的五档 + More，默认 15m 选中", async () => {
    const { renderer } = renderTabs(DEFAULT_INTERVAL);
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <IntervalTabs value={DEFAULT_INTERVAL} onChange={vi.fn()} />
        </I18nProvider>,
      ),
    );

    const radios = renderer.container.queryAll(
      (element) => element.props.accessibilityRole === "radio",
    );
    expect(radios.map((radio) => radio.props.accessibilityLabel)).toEqual([
      "5m",
      "15m",
      "1h",
      "4h",
      "1d",
    ]);
    expect(getByRole(renderer.container, "radio", "15m").props.accessibilityState).toEqual({
      checked: true,
    });
    expect(getByRole(renderer.container, "radio", "1h").props.accessibilityState).toEqual({
      checked: false,
    });
    // 选中档的稳定锚点以 HL interval token 为键（Maestro / agent-device 按它定位当前周期）。
    expect(byTestID(renderer.container, "chart-interval-checked-15m").children).toEqual(["15m"]);
    expect(byTestID(renderer.container, "chart-interval-1h").props.accessibilityLabel).toBe("1h");

    const more = getByRole(renderer.container, "button", "More intervals");
    expect(more.props.testID).toBe("chart-interval-overflow");

    await act(async () => renderer.unmount());
  });

  it("常驻档把正确 resolution 交给既有回调", async () => {
    const onChange = vi.fn();
    const { renderer } = renderTabs("15", onChange);
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <IntervalTabs value="15" onChange={onChange} />
        </I18nProvider>,
      ),
    );

    for (const [label, resolution] of [
      ["5m", "5"],
      ["1h", "60"],
      ["4h", "240"],
      ["1d", "1D"],
    ] as const) {
      await act(async () => getByRole(renderer.container, "radio", label).props.onPress());
      expect(onChange).toHaveBeenLastCalledWith(resolution);
    }

    await act(async () => renderer.unmount());
  });

  it("选中档落在 More 里时 More 顶上显示该档，选中锚点随档挂在 More 上", async () => {
    const { renderer } = renderTabs("120");
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <IntervalTabs value="120" onChange={vi.fn()} />
        </I18nProvider>,
      ),
    );

    const more = getByRole(renderer.container, "button", "More intervals");
    expect(more.props.accessibilityValue).toEqual({ text: "2h" });
    expect(byTestID(more, "chart-interval-checked-2h").children).toEqual(["2H"]);
    expect(getByRole(renderer.container, "radio", "15m").props.accessibilityState).toEqual({
      checked: false,
    });

    await act(async () => renderer.unmount());
  });

  it("点 More 开周期条自持的 sheet；选中即把 resolution 交给既有回调并关闭（SIGLA-1910）", async () => {
    const onChange = vi.fn();
    const { renderer } = renderTabs("15", onChange);
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <IntervalTabs value="15" onChange={onChange} />
        </I18nProvider>,
      ),
    );
    const native = nativeSheetFake.sheet("chart-interval-more-native-sheet");
    expect(native.mounted).toBe(false);

    await act(async () =>
      getByRole(renderer.container, "button", "More intervals").props.onPress(),
    );
    expect(native.mounted).toBe(true);

    await act(async () => getByRole(renderer.container, "radio", "1w").props.onPress());
    expect(onChange).toHaveBeenCalledExactlyOnceWith("1W");
    expect(native.mounted).toBe(false);

    await act(async () => renderer.unmount());
  });
});

describe("IntervalMoreSheet", () => {
  it("列出其余九档，选中项打勾并把 resolution 交回（body 不自关，ADR-0233）", async () => {
    const onSelect = vi.fn();
    const renderer = createRoot({ textComponentTypes: ["Text"] });
    await act(async () =>
      renderer.render(
        <I18nProvider i18n={i18n}>
          <IntervalMoreSheet value="120" onSelect={onSelect} />
        </I18nProvider>,
      ),
    );

    const radios = renderer.container.queryAll(
      (element) => element.props.accessibilityRole === "radio",
    );
    expect(radios.map((radio) => radio.props.accessibilityLabel)).toEqual([
      "1m",
      "3m",
      "30m",
      "2h",
      "8h",
      "12h",
      "3d",
      "1w",
      "1M",
    ]);
    expect(getByRole(renderer.container, "radio", "2h").props.accessibilityState).toEqual({
      selected: true,
    });

    await act(async () => getByRole(renderer.container, "radio", "1w").props.onPress());
    expect(onSelect).toHaveBeenCalledWith("1W");

    await act(async () => renderer.unmount());
  });
});
