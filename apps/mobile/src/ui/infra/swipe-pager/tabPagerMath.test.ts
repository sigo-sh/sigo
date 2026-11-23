import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { isPageMounted, pageHeightAtPosition, pagerBoxHeight } from "./tabPagerMath";

describe("pageHeightAtPosition", () => {
  const HEIGHTS = [300, 500];

  it("整数位就是该页实测高", () => {
    expect(pageHeightAtPosition(HEIGHTS, 0)).toBe(300);
    expect(pageHeightAtPosition(HEIGHTS, 1)).toBe(500);
  });

  it("横滑中途在两页高度之间插值，高的那页不会被矮页的高度裁掉", () => {
    expect(pageHeightAtPosition(HEIGHTS, 0.5)).toBe(400);
    expect(pageHeightAtPosition(HEIGHTS, 0.25)).toBe(350);
  });

  it("越界（回弹过冲）钳到端页", () => {
    expect(pageHeightAtPosition(HEIGHTS, -0.3)).toBe(300);
    expect(pageHeightAtPosition(HEIGHTS, 1.6)).toBe(500);
  });

  it("某页还没量到（0）时退回另一页的高度，不塌成 0", () => {
    expect(pageHeightAtPosition([300, 0], 0.5)).toBe(300);
    expect(pageHeightAtPosition([0, 500], 0.5)).toBe(500);
  });

  it("一页都没量到也给 1pt 而不是 0——0 高的 pager 把页子树全量成 0，环起不来（SIGLA-676）", () => {
    expect(pageHeightAtPosition([0, 0], 0.5)).toBe(1);
    expect(pageHeightAtPosition([], 0)).toBe(1);
  });
});

describe("pagerBoxHeight", () => {
  it("取最高那页——盒子要装得下任一页，多出来的由裁剪窗挡住", () => {
    expect(pagerBoxHeight([300, 500])).toBe(500);
    expect(pagerBoxHeight([500, 300])).toBe(500);
  });

  it("还没量到的页（0）不参与——它不该把盒子压矮", () => {
    expect(pagerBoxHeight([0, 500, 0])).toBe(500);
  });

  it("一页都没量到给 1pt 而不是 0，量高的环才起得来（SIGLA-676）", () => {
    expect(pagerBoxHeight([])).toBe(1);
    expect(pagerBoxHeight([0, 0])).toBe(1);
  });

  it("盒装得下裁剪窗要的任一高度——插值高全程不超过盒高（SIGLA-686）", () => {
    // 插值高在 300↔500 之间每帧变，盒高全程 500（它压根不收 position）：超出去就会露出裁剪边。
    const heights = [300, 500];
    for (const position of [0, 0.25, 0.5, 0.75, 1]) {
      expect(pageHeightAtPosition(heights, position)).toBeLessThanOrEqual(pagerBoxHeight(heights));
    }
  });
});

describe("worklet 声明顺序（SIGLA-678）", () => {
  // `pageHeightAtPosition` 是 worklet，`BOOTSTRAP_HEIGHT` 是它按值快照的闭包捕获值：worklet 不提升，
  // 捕获值排到 worklet 后面就是 UI 线程红屏，而 vitest 不经 worklets babel 插件、断言照样全绿。
  const readSource = () => readFileSync(resolve(import.meta.dirname, "./tabPagerMath.ts"), "utf8");
  /** 注释里要写这种坏形态本身，断言前先剥掉注释，否则自证失败。 */
  const codeOnly = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  it("BOOTSTRAP_HEIGHT 声明在引用它的 pageHeightAtPosition 之前", () => {
    const source = codeOnly(readSource());
    const constantDeclaration = source.indexOf("const BOOTSTRAP_HEIGHT");
    const workletDeclaration = source.indexOf("export function pageHeightAtPosition");
    expect(constantDeclaration).toBeGreaterThan(-1);
    expect(workletDeclaration).toBeGreaterThan(constantDeclaration);
  });

  it("BOOTSTRAP_HEIGHT 不被写成参数默认值（参数作用域读不到闭包）", () => {
    // 只盯参数表：函数体里读它是合法的（`apps/mobile/docs/animation/README.md` 规则 ② 指定的正是「默认值改到体内取」），
    // 整文件搜 `= BOOTSTRAP_HEIGHT` 会把那条修法本身也判红。
    const signature = /export function pageHeightAtPosition\(([\s\S]*?)\)\s*:/.exec(
      codeOnly(readSource()),
    )?.[1];
    expect(signature).toBeDefined();
    expect(signature).not.toMatch(/=\s*BOOTSTRAP_HEIGHT/);
  });
});

describe("isPageMounted", () => {
  it("选中页与左右各一页在场——一次横滑能露出来的都不会是空的", () => {
    expect(isPageMounted(0, 1)).toBe(true);
    expect(isPageMounted(1, 1)).toBe(true);
    expect(isPageMounted(2, 1)).toBe(true);
  });

  it("隔着一页以上的不挂内容（三 tab 的 Chart 底栏停在 Book 时，Funding 不起订阅）", () => {
    expect(isPageMounted(2, 0)).toBe(false);
    expect(isPageMounted(0, 2)).toBe(false);
  });
});
