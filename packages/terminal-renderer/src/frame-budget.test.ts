// 渲染器每帧工作量回退门禁（SIGO-307）：按操作数与帧数断言，不看墙钟，随 `pnpm check` 与 CI 一起跑。
// 每帧耗时的墙钟基线（perf.test.ts）随机器负载与 GPU 争用波动，只在本机 `pnpm perf` 里比；渲染器每帧耗时
// 的回退来自「每帧多做了活」，这里量的就是做活的次数：
// - 流式输出：每写一段输出，渲染器恰好画一帧，这一帧只从屏幕 SAB 拉一次（帧号变了才拉）；
// - 回看平滑滚动：只改亚行平移，屏幕 SAB 没变，所以滚动的每一帧都不拉 SAB（不重建格子）；
// - 四个窗格同批刷屏：每个窗格每段输出各画一帧、各拉一次。
// 故意劣化的演示见票 SIGO-307 证据：让 `pullContent` 不看 `screenChanged` 每帧都拉，滚动用例变红。
import { afterEach, beforeAll, describe, expect, inject, test } from "vitest";
import { page } from "vitest/browser";

import { mountPane, nextFrames, prerequisites, testHost } from "./testing/panes.ts";
import type { Pane } from "./testing/panes.ts";
import { outputLine } from "./testing/perf.ts";

const LARGE = { cols: 240, rows: 70 } as const;
const SMALL = { cols: 80, rows: 24 } as const;
const STREAM_CHUNKS = 40;
const SCROLL_FRAMES = 40;
/** 每次滚轮滚的行数（不整除：多数帧停在两行之间）。 */
const SCROLL_STEP_ROWS = 0.37;
const HIDE_CURSOR = "\x1b[2J\x1b[H\x1b[?25l";

let skip: string | undefined;
let stream: string[] = [];
const panes: Pane[] = [];

beforeAll(async () => {
  await page.viewport(2600, 1400);
  skip = await prerequisites();
  // 这组是 CI 上的渲染器每帧工作量门禁：CI 上没有可用后端就整组跳过等于门禁消失，直接失败。
  if (skip && inject("ci")) throw new Error(`CI 上渲染器每帧工作量门禁跑不起来：${skip}`);
  let seed = 0;
  stream = Array.from({ length: STREAM_CHUNKS }, () => {
    let chunk = "";
    for (let line = 0; line < 3; line += 1) chunk += outputLine((seed += 1));
    return chunk;
  });
});

afterEach(() => {
  for (const pane of panes.splice(0)) pane.cleanup();
});

async function mount(size: { cols: number; rows: number }) {
  const pane = await mountPane({ ...size, host: testHost() });
  panes.push(pane);
  return pane;
}

/** 写入后的 `frames` 之和与逐帧读数。 */
async function drawChunks(pane: Pane, chunks: readonly string[]) {
  const pulls: number[] = [];
  for (const chunk of chunks) {
    pane.write(chunk);
    pulls.push((await pane.settle()).frames);
  }
  return pulls;
}

describe("渲染器每帧工作量", () => {
  test("大屏流式输出：每段输出画一帧，只从屏幕 SAB 拉一次", async (context) => {
    if (skip) return context.skip(skip);
    const pane = await mount(LARGE);
    pane.write(HIDE_CURSOR);
    await pane.settle();
    const pulls = await drawChunks(pane, stream);
    expect(pulls).toEqual(pulls.map(() => 1));
  });

  test("80×24 回显：每个字符画一帧，只拉一次", async (context) => {
    if (skip) return context.skip(skip);
    const pane = await mount(SMALL);
    pane.write("\x1b[2J\x1b[H$ ");
    await pane.settle();
    const pulls = await drawChunks(
      pane,
      Array.from({ length: 20 }, () => "a"),
    );
    expect(pulls).toEqual(pulls.map(() => 1));
  });

  test("回看平滑滚动：亚行平移的每一帧都不重新拉屏幕 SAB", async (context) => {
    if (skip) return context.skip(skip);
    const pane = await mount(LARGE);
    pane.write(HIDE_CURSOR);
    await drawChunks(pane, stream);
    const canvas = pane.host.querySelector("canvas");
    if (!canvas) throw new Error("视图里没有画布");
    const step = pane.view.cellSize.height * SCROLL_STEP_ROWS;
    const pulls: number[] = [];
    for (let index = 0; index < SCROLL_FRAMES; index += 1) {
      canvas.dispatchEvent(
        new WheelEvent("wheel", { deltaY: -step, deltaMode: 0, bubbles: true, cancelable: true }),
      );
      await nextFrames(1);
      pulls.push((await pane.settle()).frames);
    }
    // 历史不够长则滚动没走起来，下面的 0 就不说明问题。
    expect(pane.view.getScroll().offset).toBeGreaterThan(SCROLL_FRAMES * SCROLL_STEP_ROWS * 0.5);
    expect(pulls).toEqual(pulls.map(() => 0));
  });

  test("四个窗格同批刷屏：每个窗格每段输出各拉一次", async (context) => {
    if (skip) return context.skip(skip);
    const four = await Promise.all([0, 1, 2, 3].map(() => mount({ cols: 120, rows: 35 })));
    for (const pane of four) pane.write(HIDE_CURSOR);
    await Promise.all(four.map((pane) => pane.settle()));
    for (const chunk of stream.slice(0, 20)) {
      for (const pane of four) pane.write(chunk);
      const events = await Promise.all(four.map((pane) => pane.settle()));
      expect(events.map((event) => event.frames)).toEqual([1, 1, 1, 1]);
    }
  });
});
