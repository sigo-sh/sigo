import { afterEach, describe, expect, test } from "vitest";

import { mountForTest, nextFrame } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";
import { cancel, commit, compose, isChromium, resetSyntheticIme } from "./testing/ime.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
  resetSyntheticIme();
});

// 预编辑串由渲染器画在光标格（交互图层，SIGO-185）：这里读视图推给渲染器的预编辑格子，每个字素
// [列, 行, 宽度, 输入法选中]。画法（字形、下划线、反色）的像素验收在 @sigo/terminal-renderer 的 interaction.test。

/** 光标隐藏（DECTCEM）：预编辑串仍按真实光标定位。 */
const HIDE_CURSOR = "\x1b[2J\x1b[H\x1b[?25l";

async function focused(options: Parameters<typeof mountForTest>[0] = {}) {
  mounted = await mountForTest(options);
  await mounted.write(HIDE_CURSOR);
  mounted.view.focus();
  return mounted;
}

/** 推给渲染器的预编辑格子：[列, 行, 宽度, 选中]；没有预编辑时为空。 */
function preedit(m: Mounted) {
  const cells = m.renderer.layer?.preedit?.cells ?? new Uint32Array(0);
  const out: [number, number, number, boolean][] = [];
  for (let index = 0; index + 2 < cells.length; index += 3) {
    const meta = cells[index + 2] ?? 0;
    out.push([cells[index] ?? 0, cells[index + 1] ?? 0, meta & 0xff, ((meta >> 8) & 1) === 1]);
  }
  return out;
}

describe("预编辑串画在光标处", () => {
  test("从光标格起排在后面的格子上，确认后消失", async () => {
    const m = await focused();
    await m.write("ab\r\n");
    await compose("ni");
    await nextFrame();
    expect(preedit(m)).toEqual([
      [0, 1, 1, false],
      [1, 1, 1, false],
    ]);
    expect(m.renderer.layer?.preedit?.text).toBe("ni");

    await commit("你");
    await nextFrame();
    expect(preedit(m)).toEqual([]);
  });

  test("宽字符按 2 格计", async () => {
    const m = await focused();
    await m.write("x");
    await compose("中文");
    await nextFrame();
    expect(preedit(m)).toEqual([
      [1, 0, 2, false],
      [3, 0, 2, false],
    ]);
  });

  test("超出行尾折到下一行行首，不产生横向滚动", async () => {
    const m = await focused();
    await m.write("x".repeat(18));
    const width = m.host.scrollWidth;
    await compose("abcd");
    await nextFrame();
    expect(preedit(m).map(([col, row]) => [col, row])).toEqual([
      [18, 0],
      [19, 0],
      [0, 1],
      [1, 1],
    ]);
    expect(m.host.scrollWidth).toBe(width);
  });

  test("宽字符放不下行尾最后一格时整个折到下一行", async () => {
    const m = await focused();
    await m.write("x".repeat(19));
    await compose("中");
    await nextFrame();
    expect(preedit(m)).toEqual([[0, 1, 2, false]]);
  });

  test("Esc 取消组合后预编辑串消失", async () => {
    const m = await focused();
    await compose("ni");
    await cancel();
    await nextFrame();
    expect(preedit(m)).toEqual([]);
  });

  test("组合期间页面与滚动容器的滚动位置不变", async () => {
    mounted = await mountForTest();
    const m = mounted;
    await m.write(HIDE_CURSOR);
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
    await m.write("x".repeat(15));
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

  test.runIf(isChromium)("输入法选中的分节标为选中（渲染器反色画），其余不选中", async () => {
    const m = await focused();
    await compose("a b", { start: 1, end: 2 });
    await nextFrame();
    expect(preedit(m).map(([, , , selected]) => selected)).toEqual([false, true, false]);
  });
});
