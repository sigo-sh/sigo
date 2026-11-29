import { afterEach, describe, expect, test } from "vitest";

import { mountForTest, nextFrame } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";

// SIGO-192：回看搜索在终端 Host 里执行（libghostty-vt 的 search），结果高亮交给渲染器。5 行终端写 30 行
// （line-00..line-29），line-00..line-24 进历史（25 行），屏幕是 line-25..29。

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

async function filled() {
  const m = await mountForTest({ cols: 20, rows: 5, withHost: true });
  mounted = m;
  await m.write(
    Array.from({ length: 30 }, (_, index) => `line-${String(index).padStart(2, "0")}`).join("\r\n"),
  );
  await nextFrame();
  return m;
}

describe("回看搜索", () => {
  test("搜到历史与屏幕里的匹配：当前项是最新的，在屏幕上就不滚，视口里的匹配交给渲染器高亮", async () => {
    const m = await filled();
    const state = await m.view.search("LINE-2");
    // line-20..29：ASCII 不分大小写。
    expect(state).toEqual({ query: "LINE-2", total: 10, index: 0 });
    expect(m.view.getScroll().offset).toBe(0);
    await nextFrame();
    // 屏幕是 line-25..29（视口第 0..4 行），全是匹配；当前项 line-29 在第 4 行。
    const matches = m.renderer.layer?.matches;
    expect(matches && [...matches.spans]).toEqual([
      4, 0, 4, 5, 3, 0, 3, 5, 2, 0, 2, 5, 1, 0, 1, 5, 0, 0, 0, 5,
    ]);
    expect(matches?.active).toBe(0);
  });

  test("换到历史里的匹配时滚过去，放在视口中间；首尾循环", async () => {
    const m = await filled();
    await m.view.search("line-02");
    // 只有一个匹配，在历史第 2 行：想把它放在视口中间（第 2 行）要回看 25 行，正好到历史顶端。
    expect(m.view.getScroll().offset).toBe(25);
    await nextFrame();
    expect(m.renderer.layer?.matches).toEqual({ spans: Uint32Array.of(2, 0, 2, 6), active: 0 });

    // 历史第 10 行：回看 17 行时视口顶是第 8 行，它落在视口第 2 行。
    await m.view.search("line-10");
    expect(m.view.getScroll().offset).toBe(17);

    await m.view.search("line-1");
    const forward = m.view.searchStep(1);
    expect(forward).toEqual({ query: "line-1", total: 10, index: 1 });
    expect(m.view.searchStep(-1).index).toBe(0);
    expect(m.view.searchStep(-1).index).toBe(9);
  });

  test("结束搜索撤掉高亮", async () => {
    const m = await filled();
    const events: number[] = [];
    m.view.on("search", (state) => events.push(state.total));
    await m.view.search("line-29");
    m.view.clearSearch();
    await nextFrame();
    expect(m.renderer.layer?.matches ?? null).toBeNull();
    expect(events).toEqual([1, 0]);
  });

  test("搜索中来了新输出：结果跟着刷新", async () => {
    const m = await filled();
    await m.view.search("fresh");
    expect((await m.view.search("fresh")).total).toBe(0);
    await m.write("\r\nfresh output");
    await expect.poll(() => m.renderer.layer?.matches?.spans.length ?? 0).toBe(4);
  });
});
