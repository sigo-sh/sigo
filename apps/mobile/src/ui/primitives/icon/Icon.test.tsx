// SIGLA-1692：图标单门的 Android 实现（vitest 不认平台后缀，`./Icon` 解析到本实现）——原样渲染 Ionicons。
import { act, type ReactElement } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it } from "vitest";

import { Icon } from "./Icon";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function glyph(node: ReactElement): TestInstance {
  const renderer = createRoot();
  act(() => renderer.render(node));
  const matches = renderer.container.queryAll((el) => el.type === "Ionicons");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("Icon · Android（Ionicons）", () => {
  it("字形名原样交给 Ionicons，尺寸 / 颜色 / 读屏属性透传", () => {
    expect(
      glyph(
        <Icon
          name="notifications-off-outline"
          size={13}
          color="#999999"
          accessibilityLabel="Notifications muted"
          testID="muted"
        />,
      ).props,
    ).toMatchObject({
      name: "notifications-off-outline",
      size: 13,
      color: "#999999",
      accessibilityLabel: "Notifications muted",
      testID: "muted",
    });
  });

  it("读屏默认与 iOS 一致：不给 accessibilityLabel 即不是元素", () => {
    expect(glyph(<Icon name="search" size={17} color="#999999" />).props.accessible).toBe(false);
    expect(
      glyph(<Icon name="search" size={17} color="#999999" accessibilityLabel="Search" />).props
        .accessible,
    ).toBe(true);
  });

  it("装饰图标 accessible={false} 透传，读屏跳过", () => {
    expect(
      glyph(<Icon name="search" size={17} color="#999999" accessible={false} />).props.accessible,
    ).toBe(false);
  });
});
