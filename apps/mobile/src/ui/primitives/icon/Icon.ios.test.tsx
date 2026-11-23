// SIGLA-1692：图标单门的 iOS 实现——字形名经 `foundation/iconName` 映射表换成 SF Symbol 交给 SymbolView。
import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { ICON_SF_SYMBOLS } from "../../foundation/iconName";
import { Icon } from "./Icon.ios";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("expo-symbols", () => ({ SymbolView: "SymbolView" }));

function symbol(node: ReactElement): TestInstance {
  const renderer = createRoot();
  act(() => renderer.render(node));
  const matches = renderer.container.queryAll((el) => el.type === "SymbolView");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("Icon · iOS（SF Symbols）", () => {
  it("字形名换成映射表里的 SF Symbol，单色着色，尺寸透传", () => {
    expect(
      symbol(<Icon name="warning-outline" size={16} color="#FFAA00" testID="warn" />).props,
    ).toMatchObject({
      name: "exclamationmark.triangle",
      size: 16,
      tintColor: "#FFAA00",
      type: "monochrome",
      testID: "warn",
    });
  });

  it("outline / 实心两档各自对照（-outline ⇒ 描边，无后缀 ⇒ .fill）", () => {
    expect(ICON_SF_SYMBOLS["star-outline"]).toBe("star");
    expect(ICON_SF_SYMBOLS.star).toBe("star.fill");
  });

  it("读屏：给了 accessibilityLabel 才是元素；纯装饰图标不进 a11y 树", () => {
    expect(
      symbol(
        <Icon
          name="notifications-off-outline"
          size={13}
          color="#999999"
          accessibilityLabel="Muted"
        />,
      ).props,
    ).toMatchObject({ accessible: true, accessibilityLabel: "Muted" });
    expect(symbol(<Icon name="search" size={17} color="#999999" />).props.accessible).toBe(false);
    expect(
      symbol(
        <Icon name="search" size={17} color="#999999" accessible={false} accessibilityLabel="x" />,
      ).props.accessible,
    ).toBe(false);
  });
});
