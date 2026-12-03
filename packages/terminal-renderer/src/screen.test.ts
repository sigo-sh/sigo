// SIGO-285：渲染器直接读解析 worker 的屏幕 SAB（ADR-0028）。屏幕由 @sigo/terminal-vt 的 ScreenWriter 按其公开格式
// 手写发布（不经 VT 解析），断言 Worker 里 Rust 渲染器画上的文字；之后再发布一帧，不调任何渲染器方法，画面跟着变。
import { ScreenWriter, type PackedFrame } from "@sigo/terminal-vt/screen";
import { afterEach, beforeAll, expect, test } from "vitest";

import { createTestHost, mountPane, prerequisites, shoot } from "./testing/panes.ts";
import type { Pane } from "./testing/panes.ts";

let skip: string | undefined;
const hosts: { dispose(): void }[] = [];
const panes: Pane[] = [];

beforeAll(async () => {
  skip = await prerequisites();
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
  for (const host of hosts.splice(0)) host.dispose();
});

const COLS = 6;
const ROWS = 2;

/** 一次读屏：每行文字（ASCII），全部行标脏；光标在 (x, y)。 */
function frame(lines: readonly string[], cursor: [number, number]): PackedFrame {
  const cells = new Uint32Array(COLS * ROWS * 4);
  lines.forEach((line, y) => {
    for (let x = 0; x < line.length && x < COLS; x += 1)
      cells[(y * COLS + x) * 4] = line.codePointAt(x) ?? 0;
  });
  const info = new Uint32Array(32);
  info[0] = COLS;
  info[1] = ROWS;
  info[4] = cursor[0];
  info[5] = cursor[1];
  info[6] = 3; // 在视口内且可见
  info[7] = 1; // 实心块
  return {
    cols: COLS,
    rows: ROWS,
    info,
    cells,
    extras: new Uint32Array(ROWS * 256),
    dirty: new Uint8Array(ROWS).fill(1),
  };
}

test("挂上屏幕 SAB 后画出其中的文字；写者再发布一帧，画面自己跟上", async (context) => {
  if (skip) context.skip(skip);
  const pane = await mountPane({ cols: COLS, rows: ROWS });
  panes.push(pane);
  const writer = new ScreenWriter(COLS, ROWS);
  writer.publish(frame(["hello", "sab"], [3, 1]), "");
  pane.renderer.attachScreen(writer.buffer);
  await expect.poll(() => pane.renderer.readText()).toBe("hello\nsab");

  writer.publish(frame(["hello", "sab ok"], [6, 1]), "");
  await expect.poll(() => pane.renderer.readText(), { timeout: 2000 }).toBe("hello\nsab ok");
});

/** 下划线样式（SIGO-288 留下、SIGO-292 补画）：ghostty 样式 bit 13–15，1 单线、2 双线、3 波浪、4 点线、5 虚线。 */
const UNDERLINES = { single: 1, double: 2, curly: 3, dotted: 4, dashed: 5 } as const;
const STYLE_CELLS = 4;

for (const backend of ["auto", "webgl2"] as const)
  test(`下划线按样式画：单线、双线、波浪、点线、虚线（${backend}）`, async (context) => {
    if (skip) context.skip(skip);
    const styles = Object.entries(UNDERLINES);
    const cols = styles.length * STYLE_CELLS;
    const host = createTestHost(backend);
    hosts.push(host);
    const pane = await mountPane({ cols, rows: 1, host });
    panes.push(pane);
    const cells = new Uint32Array(cols * 4);
    styles.forEach(([, code], index) => {
      for (let x = index * STYLE_CELLS; x < (index + 1) * STYLE_CELLS; x += 1)
        cells[x * 4 + 3] = 4 | (code << 13);
    });
    const info = new Uint32Array(32);
    info[0] = cols;
    info[1] = 1;
    const writer = new ScreenWriter(cols, 1);
    writer.publish(
      {
        cols,
        rows: 1,
        info,
        cells,
        extras: new Uint32Array(256),
        dirty: new Uint8Array(1).fill(1),
      },
      "",
    );
    pane.renderer.attachScreen(writer.buffer);
    await expect.poll(() => pane.renderer.readText()).toBe("");
    await pane.settle();

    const viewport = pane.host.querySelector("canvas") ?? pane.host;
    // WebKit：Worker 里转出去的画布，GPU 做完后何时上屏不定（新画布第一次截图常是空的）：等到有下划线再量。
    const inked = (image: Awaited<ReturnType<typeof shoot>>) =>
      image.data.some(
        (value, at) => at % 4 < 3 && Math.abs(value - (image.data[at % 4] ?? 0)) > 40,
      );
    await expect.poll(async () => inked(await shoot(viewport)), { timeout: 5000 }).toBe(true);
    const shot = await shoot(viewport);
    const background = shot.data.slice(0, 3);
    const ink = (x: number, y: number) => {
      const at = (y * shot.width + x) * 4;
      return [0, 1, 2].some((c) => Math.abs((shot.data[at + c] ?? 0) - (background[c] ?? 0)) > 40);
    };
    const cellWidth = shot.width / cols;
    /** 一段样式里：有墨的像素行（相邻行合成一条带）、每列墨迹所在的行、有墨的列占比。 */
    const measure = (index: number) => {
      const x0 = Math.ceil(index * STYLE_CELLS * cellWidth) + 1;
      const x1 = Math.floor((index + 1) * STYLE_CELLS * cellWidth) - 1;
      const rows = new Set<number>();
      const tops = new Set<number>();
      let inkedColumns = 0;
      for (let x = x0; x < x1; x += 1) {
        let top: number | undefined;
        for (let y = 0; y < shot.height; y += 1)
          if (ink(x, y)) {
            rows.add(y);
            top ??= y;
          }
        if (top !== undefined) {
          inkedColumns += 1;
          tops.add(top);
        }
      }
      const sorted = [...rows].sort((a, b) => a - b);
      const bands = sorted.filter((y, i) => i === 0 || y !== (sorted[i - 1] ?? 0) + 1).length;
      return { bands, tops: tops.size, coverage: inkedColumns / (x1 - x0) };
    };
    const [single, double, curly, dotted, dashed] = styles.map((_, index) => measure(index));
    // 单线：一条连续的带。
    expect(single).toMatchObject({ bands: 1, tops: 1 });
    expect(single?.coverage).toBe(1);
    // 双线：两条带，列列都有。
    expect(double?.bands).toBe(2);
    expect(double?.coverage).toBe(1);
    // 波浪：列列都有墨，但墨迹顶端随列起伏。
    expect(curly?.coverage).toBe(1);
    expect(curly?.tops).toBeGreaterThan(2);
    // 点线、虚线：同一条带上断断续续；点线比虚线断得多。
    expect(dotted?.bands).toBe(1);
    expect(dashed?.bands).toBe(1);
    expect(dotted?.coverage).toBeGreaterThan(0.3);
    expect(dotted?.coverage).toBeLessThan(0.7);
    expect(dashed?.coverage).toBeGreaterThan(dotted?.coverage ?? 1);
    expect(dashed?.coverage).toBeLessThan(0.9);
  });
