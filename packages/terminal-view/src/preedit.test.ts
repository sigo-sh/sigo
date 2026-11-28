import { afterEach, describe, expect, test } from "vitest";

import { TEST_THEME, mountForTest, nextFrame } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";
import {
  cancel,
  commit,
  compose,
  isChromium,
  resetSyntheticIme,
  screenshot,
} from "./testing/ime.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
  resetSyntheticIme();
});

/**
 * 光标隐藏（DECTCEM）：画面上的光标块不干扰像素判断，预编辑串仍按真实光标定位。
 * 只隐藏光标时 ghostty-web 渲染器不重画光标行（旧光标块留在画面上），所以再写一个空格并退回，让该行变脏。
 * 先清屏：同一引擎上新建的终端会带着上一个已释放终端的格子内容（ghostty-web 0.4.0 现象，另行跟进）。
 */
const HIDE_CURSOR = "\x1b[2J\x1b[H\x1b[?25l \b";

async function focused(options: Parameters<typeof mountForTest>[0] = {}) {
  mounted = await mountForTest(options);
  mounted.view.write(HIDE_CURSOR);
  mounted.view.focus();
  return mounted;
}

const FG = TEST_THEME.foreground;
const BG = TEST_THEME.background;

/** 一行里哪些格子有前景色（预编辑串的字形或下划线）。 */
async function occupied(m: Mounted, row: number, cols: number) {
  const shot = await screenshot(m);
  return Array.from({ length: cols }, (_, col) => shot.cellHasColor(col, row, FG));
}

describe("预编辑串画在光标处", () => {
  test("从光标格起盖在后面的格子上，确认后消失", async () => {
    const m = await focused();
    m.view.write("ab\r\n");
    await compose("ni");
    await nextFrame();
    expect(await occupied(m, 1, 5)).toEqual([true, true, false, false, false]);
    // 已有内容不被推开：第 0 行仍是「ab」。
    expect(await occupied(m, 0, 3)).toEqual([true, true, false]);

    await commit("你");
    await nextFrame();
    expect(await occupied(m, 1, 5)).toEqual([false, false, false, false, false]);
  });

  test("宽字符按 2 格计", async () => {
    const m = await focused();
    m.view.write("x");
    await compose("中文");
    await nextFrame();
    expect(await occupied(m, 0, 7)).toEqual([true, true, true, true, true, false, false]);
  });

  test("超出行尾折到下一行行首，不产生横向滚动", async () => {
    const m = await focused();
    m.view.write("x".repeat(18));
    const width = m.host.scrollWidth;
    await compose("abcd");
    await nextFrame();
    const shot = await screenshot(m);
    expect([18, 19].map((col) => shot.cellHasColor(col, 0, FG))).toEqual([true, true]);
    expect([0, 1, 2].map((col) => shot.cellHasColor(col, 1, FG))).toEqual([true, true, false]);
    expect(m.host.scrollWidth).toBe(width);
  });

  test("宽字符放不下行尾最后一格时整个折到下一行", async () => {
    const m = await focused();
    m.view.write("x".repeat(19));
    await compose("中");
    await nextFrame();
    const shot = await screenshot(m);
    expect(shot.cellIsOnly(19, 0, BG)).toBe(true);
    expect([0, 1, 2].map((col) => shot.cellHasColor(col, 1, FG))).toEqual([true, true, false]);
  });

  test("Esc 取消组合后预编辑串消失", async () => {
    const m = await focused();
    await compose("ni");
    await cancel();
    await nextFrame();
    expect(await occupied(m, 0, 3)).toEqual([false, false, false]);
  });

  test("组合期间页面与滚动容器的滚动位置不变", async () => {
    mounted = await mountForTest();
    const m = mounted;
    m.view.write(HIDE_CURSOR);
    // 宿主放进一个可滚动的窄容器，页面本身也滚动过。
    const scroller = document.createElement("div");
    Object.assign(scroller.style, { width: "120px", height: "60px", overflow: "auto" });
    const spacer = document.createElement("div");
    spacer.style.height = "3000px";
    document.body.prepend(spacer);
    document.body.append(scroller);
    scroller.append(m.host);
    window.scrollTo(0, 200);
    scroller.scrollLeft = 30;
    scroller.scrollTop = 10;
    m.view.write("x".repeat(15));
    m.view.focus();
    const before = { page: window.scrollY, left: scroller.scrollLeft, top: scroller.scrollTop };
    try {
      await compose("zhongwenshuru");
      await nextFrame();
      await compose("zhongwenshurufa");
      await nextFrame();
      expect({ page: window.scrollY, left: scroller.scrollLeft, top: scroller.scrollTop }).toEqual(
        before,
      );
    } finally {
      spacer.remove();
      scroller.remove();
    }
  });

  test.runIf(isChromium)("输入法选中的分节反色高亮，其余只画下划线", async () => {
    const m = await focused();
    // 选中的是中间的空格：反色后整格几乎都是前景色；两侧未选中的格子只有字形和下划线。
    await compose("a b", { start: 1, end: 2 });
    await nextFrame();
    const shot = await screenshot(m);
    expect(shot.cellShare(1, 0, FG)).toBeGreaterThan(0.9);
    expect(shot.cellShare(0, 0, FG)).toBeLessThan(0.5);
    expect(shot.cellShare(2, 0, FG)).toBeLessThan(0.5);
  });
});
