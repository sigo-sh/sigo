// SIGO-285：渲染器直接读解析 worker 的屏幕 SAB（ADR-0028）。屏幕由 @sigo/terminal-vt 的 ScreenWriter 按其公开格式
// 手写发布（不经 VT 解析），断言 Worker 里 Rust 渲染器画上的文字；之后再发布一帧，不调任何渲染器方法，画面跟着变。
import { ScreenWriter, type PackedFrame } from "@sigo/terminal-vt/screen";
import { afterEach, beforeAll, expect, test } from "vitest";

import { mountPane, prerequisites } from "./testing/panes.ts";
import type { Pane } from "./testing/panes.ts";

let skip: string | undefined;
const panes: Pane[] = [];

beforeAll(async () => {
  skip = (await prerequisites()) ?? (crossOriginIsolated ? undefined : "页面没有跨源隔离");
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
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
