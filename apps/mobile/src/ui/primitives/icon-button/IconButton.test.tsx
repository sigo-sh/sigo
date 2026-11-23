import { act } from "react";
import { createRoot, type TestInstance } from "test-renderer";
import { describe, expect, it, vi } from "vitest";

import { IconButton } from "./IconButton";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("react-native", () => ({ Pressable: "Pressable", View: "View" }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: "Ionicons" }));
vi.mock("../../../platform/theme/useThemeColors", () => ({
  useThemeColors: () => ({ primary: "#ACCENT", foreground: "#TEXT", mutedForeground: "#TEXT2" }),
}));

function render(node: React.ReactElement): TestInstance {
  const renderer = createRoot({ textComponentTypes: ["Text"] });
  act(() => renderer.render(node));
  return renderer.container;
}

function pressable(container: TestInstance): TestInstance {
  const matches = container.queryAll((el) => el.type === "Pressable");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

function icon(container: TestInstance): TestInstance {
  const matches = container.queryAll((el) => el.type === "Ionicons");
  expect(matches).toHaveLength(1);
  return matches[0] as TestInstance;
}

describe("IconButton", () => {
  // 设计稿 `ui.jsx` 的 IconBtn 是 `background: "transparent"` **恒定**，激活态只把字色换成 accent。
  // 我方原先是「常驻 fill-2 底 + 激活换 fill 底」——白画布下那块灰底格外显眼，
  // 正是与稿差最远的一处。静态形态必须无底。
  it("静态无底：className 里不出现任何常驻背景类", () => {
    const cls = pressable(render(<IconButton name="search" />)).props.className as string;
    expect(cls).not.toMatch(/(^|\s)bg-/);
  });

  it("激活态照稿只换图标颜色，不加底", () => {
    const idle = render(<IconButton name="search" />);
    const on = render(<IconButton name="search" active />);
    expect(pressable(on).props.className).toBe(pressable(idle).props.className);
    expect(icon(idle).props.color).toBe("#TEXT2");
    expect(icon(on).props.color).toBe("#ACCENT");
  });

  // 稿里顶栏动作图标（star / 搜索 / 通知…）是 text2，但 chart 屏的 back 稿上显式写了
  // `color: T.text`——同屏两颗按钮故意不同色。默认档必须留在 muted，否则一改就把另外 11 处
  // 消费点一起提亮。
  it("默认 muted 档 = mutedForeground", () => {
    expect(icon(render(<IconButton name="search" />)).props.color).toBe("#TEXT2");
  });

  it("strong 档 = text（满对比，给 back 这类主导航图标）", () => {
    expect(icon(render(<IconButton name="chevron-back" tone="strong" />)).props.color).toBe(
      "#TEXT",
    );
  });

  it("active 优先于 tone：激活态恒 accent", () => {
    expect(icon(render(<IconButton name="star" tone="strong" active />)).props.color).toBe(
      "#ACCENT",
    );
  });

  // 色档只换图标色，不得顺手带出底/尺寸差异（稿的 IconBtn 恒无底这条对两档同时成立）。
  it("strong 档不改 className（仍恒无底）", () => {
    const muted = render(<IconButton name="chevron-back" />);
    const strong = render(<IconButton name="chevron-back" tone="strong" />);
    expect(pressable(strong).props.className).toBe(pressable(muted).props.className);
  });

  // 稿是 web 静态图，答不了触感。RN 的 Pressable 默认零反馈，纯图标按钮会像点了没反应，
  // 故按下期给底（`active:` 前缀 = 按住才出现，抬手即消失），静态形态仍与稿逐字一致。
  it("按下期才给底（active: 前缀），抬手即恢复无底", () => {
    const cls = pressable(render(<IconButton name="search" />)).props.className as string;
    expect(cls).toContain("active:bg-fill-2");
  });

  // 圆形（capsule，ADR-0203 决策 5）：圆角 = 边长 / 2；边长不足 44 用 hitSlop 补到 44。
  it.each([
    [40, 20, 2],
    [36, 18, 4],
    [28, 14, 8],
    [44, 22, 0],
  ])("边长 %i ⇒ 圆角 %i、每侧补 %i", (size, radius, slop) => {
    expect(pressable(render(<IconButton name="search" size={size} />)).props).toMatchObject({
      hitSlop: slop,
      style: { width: size, height: size, borderRadius: radius },
    });
  });

  it("不传 size 时默认 40", () => {
    expect(pressable(render(<IconButton name="search" />)).props.style).toEqual({
      width: 40,
      height: 40,
      borderRadius: 20,
    });
  });
});
