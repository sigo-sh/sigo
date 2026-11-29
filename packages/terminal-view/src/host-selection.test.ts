import { afterEach, describe, expect, test } from "vitest";

import { mountForTest, nextFrame } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";
import { canvasOf, cellPoint, copyFrom, mouseAt, textareaOf } from "./testing/pointer.ts";
import type { MouseOptions } from "./testing/pointer.ts";

// SIGO-192：选区交给终端 Host（libghostty-vt 的选区手势，与 Ghostty 一致），双击落在 URL / 路径上时选整段
// （Ghostty Surface 的双击规则）。期望值按写进去的文字手算，按 Ghostty 的分词符（不含 `/` `.` `-`）。

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

async function mountWith(text: string, cols = 40, rows = 5) {
  const m = await mountForTest({ cols, rows, withHost: true });
  mounted = m;
  await m.write(text);
  await nextFrame();
  return m;
}

/** 在一格上连点 `clicks` 次（每次按下、松开，detail 递增）。 */
function clicks(m: Mounted, col: number, row: number, count: number, options: MouseOptions = {}) {
  const canvas = canvasOf(m);
  const point = cellPoint(m, col, row);
  for (let detail = 1; detail <= count; detail++) {
    mouseAt(canvas, "mousedown", point, { ...options, detail });
    mouseAt(canvas, "mouseup", point, { ...options, detail });
  }
}

async function settled(m: Mounted) {
  // 结果经 Node 侧命令往返回来：等选区事件落定。
  await expect.poll(() => m.renderer.layer?.selection !== undefined).toBe(true);
  await nextFrame();
  await nextFrame();
}

describe("Host 选区手势", () => {
  test("双击选词按 Ghostty 的分词：连字符与点不断词", async () => {
    const m = await mountWith("run some-pkg.v2 now");
    const events: string[] = [];
    m.view.on("selection", (text) => events.push(text));
    clicks(m, 6, 0, 2);
    await expect.poll(() => events).toEqual(["some-pkg.v2"]);
    expect(m.view.getSelection()).toBe("some-pkg.v2");
    expect(m.renderer.layer?.selection).toEqual({
      startRow: 0,
      startCol: 4,
      endRow: 0,
      endCol: 14,
      rectangle: false,
    });
  });

  test("双击 URL 选整段（Ghostty 的双击规则：链接盖过按词）", async () => {
    const m = await mountWith("see https://example.com/a?b=1, ok");
    const events: string[] = [];
    m.view.on("selection", (text) => events.push(text));
    // 落在 `example` 上：按词只会选到 `//example.com/a?b=1,`（冒号是分词符）。
    clicks(m, 14, 0, 2);
    await expect.poll(() => events).toEqual(["https://example.com/a?b=1"]);
  });

  test("双击带点的相对路径选整段", async () => {
    const m = await mountWith("modified:   src/config/url.zig");
    const events: string[] = [];
    m.view.on("selection", (text) => events.push(text));
    clicks(m, 16, 0, 2);
    await expect.poll(() => events).toEqual(["src/config/url.zig"]);
  });

  test("三击选整行", async () => {
    const m = await mountWith("first\r\nsecond: line here");
    const events: string[] = [];
    m.view.on("selection", (text) => events.push(text));
    clicks(m, 2, 1, 3);
    await expect.poll(() => events.at(-1)).toBe("second: line here");
  });

  test("拖选按 Ghostty 的半格规则；复制拿 Host 给的文字（软换行接回）", async () => {
    const m = await mountWith("0123456789abcdefghij", 10, 4);
    const canvas = canvasOf(m);
    const { width } = m.view.cellSize;
    const start = cellPoint(m, 0, 0);
    mouseAt(canvas, "mousedown", { x: start.x - width * 0.4, y: start.y });
    // 拖到第 1 行第 5 格的右半边：第 5 格算选上。
    const end = cellPoint(m, 5, 1);
    mouseAt(canvas, "mousemove", { x: end.x + width * 0.3, y: end.y }, { buttons: 1 });
    mouseAt(canvas, "mouseup", { x: end.x + width * 0.3, y: end.y });
    await expect.poll(() => m.view.getSelection()).toBe("0123456789abcdef");
    expect(copyFrom(textareaOf(m))).toBe("0123456789abcdef");
  });

  test("按 Option（macOS）/ Ctrl+Alt 拖成矩形选区", async () => {
    const m = await mountWith("abcdef\r\nghijkl\r\nmnopqr");
    const canvas = canvasOf(m);
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const options: MouseOptions = mac ? { altKey: true } : { altKey: true, ctrlKey: true };
    const { width } = m.view.cellSize;
    const start = cellPoint(m, 1, 0);
    const end = cellPoint(m, 3, 2);
    mouseAt(canvas, "mousedown", { x: start.x - width * 0.4, y: start.y }, options);
    mouseAt(canvas, "mousemove", { x: end.x + width * 0.3, y: end.y }, { buttons: 1, ...options });
    mouseAt(canvas, "mouseup", { x: end.x + width * 0.3, y: end.y }, options);
    await expect.poll(() => m.view.getSelection()).toBe("bcd\nhij\nnop");
    await settled(m);
    expect(m.renderer.layer?.selection).toEqual({
      startRow: 0,
      startCol: 1,
      endRow: 2,
      endCol: 3,
      rectangle: true,
    });
  });

  test("单击清掉已有选区", async () => {
    const m = await mountWith("hello world");
    const events: string[] = [];
    m.view.on("selection", (text) => events.push(text));
    clicks(m, 1, 0, 2);
    await expect.poll(() => events).toEqual(["hello"]);
    // 隔开连击间隔再单击。
    await new Promise((resolve) => setTimeout(resolve, 600));
    clicks(m, 8, 0, 1);
    await expect.poll(() => events).toEqual(["hello", ""]);
    expect(m.view.getSelection()).toBe("");
  });

  test("回看历史里双击：选区按历史行算，滚动后跟着内容走", async () => {
    const lines = Array.from({ length: 20 }, (_, index) => `row-${index} tail`);
    const m = await mountWith(lines.join("\r\n"));
    m.view.scrollTo(3);
    await nextFrame();
    // 5 行视口、16 行历史：回看 3 行时视口第 0 行是 row-12。
    const events: string[] = [];
    m.view.on("selection", (text) => events.push(text));
    clicks(m, 1, 0, 2);
    await expect.poll(() => events).toEqual(["row-12"]);
    m.view.scrollTo(4);
    await nextFrame();
    expect(m.renderer.layer?.selection).toMatchObject({ startRow: 1, endRow: 1 });
  });
});
