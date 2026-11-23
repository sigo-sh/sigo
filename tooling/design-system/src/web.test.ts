// web 产物 theme.css 的形态（ADR-0223 决策 1 / 4 / 5）：字号角色梯、圆角四档、布局 token 都要投影成 Tailwind 句柄。
import { WEB_LAYOUT, WEB_TYPE_RAMP } from "@sigla/design-tokens";

import { renderWebTheme } from "./web";

const css = renderWebTheme();
const block = (header: string) => {
  const start = css.indexOf(`${header} {`);
  if (start === -1) throw new Error(`theme.css 没有 ${header} 块`);
  return css.slice(start, css.indexOf("\n}", start));
};

describe("web theme.css", () => {
  it("字号角色梯进 @theme（rem = px / 16），生成 text-<档名>", () => {
    const theme = block("@theme");
    for (const [name, step] of Object.entries(WEB_TYPE_RAMP)) {
      expect(theme).toContain(`--text-${name}: ${step.size / 16}rem;`);
      expect(theme).toContain(`--text-${name}--line-height: ${step.lineHeight / 16}rem;`);
    }
    expect(theme).toContain("--text-body: 0.8125rem;");
  });

  it("旧 text-2xs 已删，字号档只剩角色梯", () => {
    expect(block("@theme")).not.toContain("--text-2xs");
  });

  it("圆角四档 + 同心菜单行进 @theme inline（旧浮层档与 --radius 派生档已删）", () => {
    const bridge = block("@theme inline");
    for (const line of [
      "--radius-control: 6px;",
      "--radius-container: 10px;",
      "--radius-surface: 12px;",
      "--radius-overlay-item: 7px;",
    ]) {
      expect(bridge).toContain(line);
    }
    for (const gone of ["--radius-overlay:", "--radius-overlay-panel:", "--radius:"])
      expect(`${block(":root")}${bridge}`).not.toContain(gone);
    // rounded-full 走 Tailwind 默认，不覆写
    expect(bridge).not.toContain("--radius-full");
  });

  it("布局 token：:root 取值 + spacing 桥接", () => {
    const root = block(":root");
    const bridge = block("@theme inline");
    for (const [name, px] of Object.entries(WEB_LAYOUT)) {
      expect(root).toContain(`--${name}: ${px}px;`);
      expect(bridge).toContain(`--spacing-${name}: var(--${name});`);
    }
  });

  it("布局 token 不随主题变，不进 .dark", () => {
    expect(block(".dark")).not.toContain("--shell-gap");
  });
});
