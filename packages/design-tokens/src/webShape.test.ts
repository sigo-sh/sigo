// web 圆角四档与布局 token（ADR-0223 决策 4 / 5）：取值钉 ADR 表，派生关系在源上断言。
import {
  concentricRadius,
  OVERLAY_ROW_INSET,
  WEB_LAYOUT,
  WEB_RADIUS,
  webRadiusDeclarations,
} from "./rules";

describe("web 圆角四档（ADR-0223 决策 4）", () => {
  it("control 6 / container 10 / surface 12 / full", () => {
    expect(WEB_RADIUS).toEqual({ control: 6, container: 10, surface: 12, full: 999 });
  });

  it("菜单行与菜单浮层同心：overlay-item = container − 行内边距 = 7", () => {
    const declarations = Object.fromEntries(webRadiusDeclarations().map((d) => [d.name, d.value]));
    expect(declarations["overlay-item"]).toBe(
      `${concentricRadius(WEB_RADIUS.container, OVERLAY_ROW_INSET)}px`,
    );
    expect(declarations["overlay-item"]).toBe("7px");
  });

  it("旧浮层档别名已删：只产出 control / container / surface / overlay-item", () => {
    expect(webRadiusDeclarations().map((d) => d.name)).toEqual([
      "control",
      "container",
      "surface",
      "overlay-item",
    ]);
  });

  it("full 不产出声明（沿用 Tailwind 默认 rounded-full）", () => {
    expect(webRadiusDeclarations().map((d) => d.name)).not.toContain("full");
  });
});

describe("web 布局 token（ADR-0223 决策 5）", () => {
  it("取值与 ADR 表一致", () => {
    expect(WEB_LAYOUT).toEqual({
      "shell-gap": 8,
      "page-x": 24,
      "page-header-h": 48,
      "section-gap": 24,
      "panel-p": 16,
      "row-dense": 28,
      row: 36,
      "row-comfy": 44,
    });
  });

  it("行高三档严格递增", () => {
    expect(WEB_LAYOUT["row-dense"]).toBeLessThan(WEB_LAYOUT.row);
    expect(WEB_LAYOUT.row).toBeLessThan(WEB_LAYOUT["row-comfy"]);
  });
});
