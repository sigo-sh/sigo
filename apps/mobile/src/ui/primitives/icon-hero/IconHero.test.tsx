import { act, type ReactElement } from "react";
import { Text } from "react-native";
import { createRoot, type Root, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { IconHero } from "./IconHero";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({
  Text: "Text",
  View: "View",
}));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({
    long: "#LONG",
    short: "#SHORT",
    info: "#INFO",
    text3: "#TEXT3",
  }),
}));

function render(node: ReactElement): Root {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer;
}

function texts(renderer: Root): string[] {
  return renderer.container
    .queryAll((element) => element.type === "Text")
    .map((element) => element.children.join(""));
}

function icon(renderer: Root): TestInstance {
  const [found] = renderer.container.queryAll((element) => element.type === "Ionicons");
  if (found === undefined) throw new Error("no icon");
  return found;
}

describe("IconHero", () => {
  it("标题 + 标识行 + 正文按序渲染，testID 落根", () => {
    const renderer = render(
      <IconHero
        testID="hero"
        icon="trash-outline"
        tone="short"
        title="Remove this account?"
        meta={<Text>0x1234…abcd</Text>}
      >
        Sigla will forget this account on this device.
      </IconHero>,
    );
    expect(renderer.container.queryAll((e) => e.props.testID === "hero")).toHaveLength(1);
    expect(texts(renderer)).toEqual([
      "Remove this account?",
      "0x1234…abcd",
      "Sigla will forget this account on this device.",
    ]);
  });

  it("标题带读屏 header 角色，正文不带", () => {
    const renderer = render(
      <IconHero icon="eye-outline" tone="info" title="Watch-only account">
        Body
      </IconHero>,
    );
    const [title, body] = renderer.container.queryAll((element) => element.type === "Text");
    expect(title?.props.accessibilityRole).toBe("header");
    expect(body?.props.accessibilityRole).toBeUndefined();
  });

  it("图标块对读屏隐藏（纯装饰）", () => {
    const renderer = render(<IconHero icon="eye-outline" tone="info" />);
    const tile = renderer.container.queryAll(
      (element) => element.props.importantForAccessibility === "no-hide-descendants",
    );
    expect(tile).toHaveLength(1);
    expect(tile[0]?.props.accessibilityElementsHidden).toBe(true);
  });

  it.each([
    ["short", "#SHORT"],
    ["long", "#LONG"],
    ["info", "#INFO"],
    ["neutral", "#TEXT3"],
  ] as const)("tone %s ⇒ 图标取对应主题色", (tone, color) => {
    const renderer = render(<IconHero icon="checkmark" tone={tone} />);
    expect(icon(renderer).props.color).toBe(color);
  });

  it("sm 档图标 22，md / lg 档 26", () => {
    expect(icon(render(<IconHero icon="checkmark" tone="long" size="sm" />)).props.size).toBe(22);
    expect(icon(render(<IconHero icon="checkmark" tone="long" />)).props.size).toBe(26);
    expect(icon(render(<IconHero icon="checkmark" tone="long" size="lg" />)).props.size).toBe(26);
  });

  it("只给正文时只渲染正文一行", () => {
    const renderer = render(
      <IconHero icon="search-outline" tone="neutral">
        No accounts match
      </IconHero>,
    );
    expect(texts(renderer)).toEqual(["No accounts match"]);
    expect(
      renderer.container.queryAll((element) => element.props.accessibilityRole === "header"),
    ).toHaveLength(0);
  });
});
