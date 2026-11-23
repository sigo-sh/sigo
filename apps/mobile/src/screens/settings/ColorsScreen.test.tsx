// SIGLA-803 屏级 RTL 测试：三段结构（预览卡 · Direction · Palette）、选项集、选中态、
// 点击落 store、Direction 文案随当前配色档变化。
import { act, createElement, type ReactNode } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ColorsScreen } from "./ColorsScreen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mocks = vi.hoisted(() => ({
  preference: "classic" as "classic" | "brand" | "colorblind",
  upTone: "cool" as "cool" | "warm",
  setColorPreference: vi.fn(),
  setUpTone: vi.fn(),
  routerBack: vi.fn(),
}));

vi.mock("react-native", () => ({ Pressable: "Pressable", Text: "Text", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("expo-router", () => ({ useRouter: () => ({ back: mocks.routerBack }) }));
vi.mock("@lingui/react", () => {
  const translate = (
    descriptor: { message?: string; id?: string; values?: Record<string, unknown> } | string,
  ) => {
    if (typeof descriptor === "string") return descriptor;
    const message = descriptor.message ?? descriptor.id ?? "";
    const values = descriptor.values;
    if (values === undefined) return message;
    return Object.entries(values).reduce(
      (acc, [key, value]) => acc.replaceAll(`{${key}}`, String(value)),
      message,
    );
  };
  return { useLingui: () => ({ _: translate, t: translate, i18n: { _: translate } }) };
});
vi.mock("@sigla/trade-settings", () => ({
  COLOR_PREFERENCES: ["classic", "brand", "colorblind"],
  UP_TONES: ["cool", "warm"],
  resolveFillTones: (preference: string, upTone: string) => ({
    long: `${preference}-${upTone}-long`,
    short: `${preference}-${upTone}-short`,
  }),
  setColorPreference: mocks.setColorPreference,
  setUpTone: mocks.setUpTone,
  useColorPreference: () => mocks.preference,
  useUpTone: () => mocks.upTone,
}));
vi.mock("../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ background: "#000", long: "#2ebd85", short: "#f6465d" }),
}));
vi.mock("../../ui", () => ({
  Icon: "Ionicons",
  Screen: "Screen",
  Header: ({ title }: { title: string }) => createElement("Header", { title }),
  Card: ({ children }: { children: ReactNode }) => createElement("Card", {}, children),
  SectionTitle: ({ children }: { children: ReactNode }) =>
    createElement("Text", { "data-section-title": true }, children),
  Tag: ({ children }: { children: ReactNode }) => createElement("Text", {}, children),
  ArrowPair: (props: { up: string; down: string }) => createElement("ArrowPair", props),
  CandlePreview: (props: { up: string; down: string }) => createElement("CandlePreview", props),
}));

function render(): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(<ColorsScreen />));
  return renderer.container;
}

describe("ColorsScreen", () => {
  beforeEach(() => {
    mocks.preference = "classic";
    mocks.upTone = "cool";
    mocks.setColorPreference.mockReset();
    mocks.setUpTone.mockReset();
    mocks.routerBack.mockReset();
  });

  it("三段结构：预览卡（Card + CandlePreview）· Direction 组 · Palette 组", () => {
    const container = render();
    expect(
      container
        .queryAll((e) => e.props["data-section-title"] === true)
        .map((e) => e.props.children),
    ).toEqual(["Direction", "Palette"]);
    expect(container.queryAll((e) => e.type === "CandlePreview")).toHaveLength(1 + 3); // 预览卡 1 + Palette 3
  });

  it("Direction 段两个选项，各带箭头预览", () => {
    const container = render();
    const rows = container.queryAll((e) => e.props.testID?.startsWith("direction-option-"));
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.props.testID)).toEqual([
      "direction-option-cool",
      "direction-option-warm",
    ]);
  });

  it("Palette 段三个选项，各带蜡烛预览", () => {
    const container = render();
    const rows = container.queryAll((e) => e.props.testID?.startsWith("palette-option-"));
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.props.testID)).toEqual([
      "palette-option-classic",
      "palette-option-brand",
      "palette-option-colorblind",
    ]);
  });

  it("选中态可见：当前档的 accessibilityState.selected 为 true，其余为 false", () => {
    const container = render();
    const paletteRows = container.queryAll((e) => e.props.testID?.startsWith("palette-option-"));
    expect(
      paletteRows.find((r) => r.props.testID === "palette-option-classic")?.props.accessibilityState
        .selected,
    ).toBe(true);
    expect(
      paletteRows.find((r) => r.props.testID === "palette-option-brand")?.props.accessibilityState
        .selected,
    ).toBe(false);

    const directionRows = container.queryAll((e) =>
      e.props.testID?.startsWith("direction-option-"),
    );
    expect(
      directionRows.find((r) => r.props.testID === "direction-option-cool")?.props
        .accessibilityState.selected,
    ).toBe(true);
    expect(
      directionRows.find((r) => r.props.testID === "direction-option-warm")?.props
        .accessibilityState.selected,
    ).toBe(false);
  });

  it("点选 Palette 选项立即落 store", () => {
    const container = render();
    const brandRow = container.queryAll((e) => e.props.testID === "palette-option-brand").at(0);
    brandRow?.props.onPress();
    expect(mocks.setColorPreference).toHaveBeenCalledWith("brand");
  });

  it("点选 Direction 选项立即落 store", () => {
    const container = render();
    const warmRow = container.queryAll((e) => e.props.testID === "direction-option-warm").at(0);
    warmRow?.props.onPress();
    expect(mocks.setUpTone).toHaveBeenCalledWith("warm");
  });

  it("Direction 文案随当前配色档变化：classic 档说 Green/Red，colorblind 档说 Blue/Orange", () => {
    mocks.preference = "classic";
    const classicContainer = render();
    const classicCool = classicContainer.queryAll(
      (e) => e.props.testID === "direction-option-cool",
    )[0];
    expect(classicCool?.props.accessibilityLabel).toBe("Green up · Red down");

    mocks.preference = "colorblind";
    const cbContainer = render();
    const cbCool = cbContainer.queryAll((e) => e.props.testID === "direction-option-cool")[0];
    expect(cbCool?.props.accessibilityLabel).toBe("Blue up · Orange down");
  });
});
