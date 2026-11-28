import { afterEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import { hexToRgb, mountForTest, nextFrame, TEST_THEME } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";
import { canvasOf, mouseAt } from "./testing/pointer.ts";
import type { ClientPoint } from "./testing/pointer.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

// 滚动条画在 canvas 右侧：距右边 4px、宽 8px 的竖条（ghostty-web CanvasRenderer.renderScrollbar）。
function stripX(m: Mounted) {
  return canvasOf(m).getBoundingClientRect().right - 8;
}

/** 右侧竖条上（自上而下）亮于背景的像素占比。 */
function stripCoverage(m: Mounted) {
  const canvas = canvasOf(m);
  const rect = canvas.getBoundingClientRect();
  const scale = canvas.width / rect.width;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas 取不到 2d 上下文");
  const x = Math.round((stripX(m) - rect.left) * scale);
  const image = context.getImageData(x, 0, 1, canvas.height);
  const background = hexToRgb(TEST_THEME.background);
  const rows: boolean[] = [];
  for (let index = 0; index < image.data.length; index += 4) {
    rows.push((image.data[index] ?? 0) > background.r + 6);
  }
  return rows;
}

/** 滑块所在的竖向范围（视口坐标）：竖条上更亮的那段。 */
function thumbCenter(m: Mounted): ClientPoint {
  const canvas = canvasOf(m);
  const rect = canvas.getBoundingClientRect();
  const scale = canvas.width / rect.width;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas 取不到 2d 上下文");
  const x = Math.round((stripX(m) - rect.left) * scale);
  const image = context.getImageData(x, 0, 1, canvas.height);
  let brightest = 0;
  for (let index = 0; index < image.data.length; index += 4)
    brightest = Math.max(brightest, image.data[index] ?? 0);
  const thumbRows: number[] = [];
  for (let index = 0; index < image.data.length; index += 4) {
    if ((image.data[index] ?? 0) >= brightest - 2) thumbRows.push(index / 4);
  }
  const middle = (thumbRows[0]! + thumbRows[thumbRows.length - 1]!) / 2;
  return { x: stripX(m), y: rect.top + middle / scale };
}

function fillHistory(m: Mounted) {
  m.view.write(Array.from({ length: 30 }, (_, index) => `L${index}`).join("\r\n"));
}

describe("滚动条", () => {
  test("有历史时指针移入出现、移出消失；没有历史时不出现", async () => {
    mounted = await mountForTest();
    await userEvent.hover(canvasOf(mounted));
    await nextFrame();
    expect(stripCoverage(mounted).some(Boolean)).toBe(false);

    fillHistory(mounted);
    await nextFrame();
    expect(stripCoverage(mounted).filter(Boolean).length).toBeGreaterThan(20);

    await userEvent.unhover(canvasOf(mounted));
    mouseAt(mounted.host.firstElementChild!, "mouseleave", { x: 0, y: 0 });
    await nextFrame();
    expect(stripCoverage(mounted).some(Boolean)).toBe(false);
  });

  test("回看中即使指针不在上面也显示", async () => {
    mounted = await mountForTest();
    fillHistory(mounted);
    mounted.view.scrollTo(4);
    await nextFrame();
    expect(stripCoverage(mounted).filter(Boolean).length).toBeGreaterThan(20);
  });

  test("拖动滑块到顶看到最早的历史，拖回底部回到最新；不产生选区或输入", async () => {
    mounted = await mountForTest();
    fillHistory(mounted);
    await userEvent.hover(canvasOf(mounted));
    await nextFrame();
    const rect = canvasOf(mounted).getBoundingClientRect();
    const canvas = canvasOf(mounted);

    const start = thumbCenter(mounted);
    mouseAt(canvas, "mousedown", start);
    mouseAt(document, "mousemove", { x: start.x, y: rect.top - 50 }, { buttons: 1 });
    mouseAt(document, "mouseup", { x: start.x, y: rect.top - 50 });
    expect(mounted.view.getScroll().offset).toBe(25);
    await nextFrame();

    const top = thumbCenter(mounted);
    expect(top.y).toBeLessThan(start.y);
    mouseAt(canvas, "mousedown", top);
    mouseAt(document, "mousemove", { x: top.x, y: rect.bottom + 50 }, { buttons: 1 });
    mouseAt(document, "mouseup", { x: top.x, y: rect.bottom + 50 });
    expect(mounted.view.getScroll().offset).toBe(0);

    expect(mounted.view.getSelection()).toBe("");
    expect(mounted.inputs).toEqual([]);
  });

  test("拖动一半行程约回看一半历史", async () => {
    mounted = await mountForTest();
    fillHistory(mounted);
    await userEvent.hover(canvasOf(mounted));
    await nextFrame();
    const canvas = canvasOf(mounted);
    const bottom = thumbCenter(mounted);
    mounted.view.scrollTo(25);
    await nextFrame();
    const top = thumbCenter(mounted);
    mounted.view.scrollTo(0);
    await nextFrame();

    mouseAt(canvas, "mousedown", bottom);
    mouseAt(document, "mousemove", { x: bottom.x, y: (bottom.y + top.y) / 2 }, { buttons: 1 });
    mouseAt(document, "mouseup", { x: bottom.x, y: (bottom.y + top.y) / 2 });
    const { offset } = mounted.view.getScroll();
    expect(offset).toBeGreaterThanOrEqual(11);
    expect(offset).toBeLessThanOrEqual(14);
  });

  test("点击滑块上方的轨道跳过去", async () => {
    mounted = await mountForTest();
    fillHistory(mounted);
    await userEvent.hover(canvasOf(mounted));
    await nextFrame();
    const rect = canvasOf(mounted).getBoundingClientRect();
    const point = { x: stripX(mounted), y: rect.top + 6 };
    mouseAt(canvasOf(mounted), "mousedown", point);
    mouseAt(document, "mouseup", point);
    expect(mounted.view.getScroll().offset).toBeGreaterThan(20);
  });
});
