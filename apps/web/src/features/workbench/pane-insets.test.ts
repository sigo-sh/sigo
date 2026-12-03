import { describe, expect, test } from "vitest";

import { PaneInsetsMemory, type PaneInsets } from "./pane-insets.ts";

// SIGO-296：从没显示过的后台窗格量不到视口留边，借别的窗格量到的。窗格底部有没有状态条（等你回复、退出码）
// 留边差一行条的高度：借错了，预定尺寸就差两行，首次点开时当场改尺寸、重排，主区多出中间帧。

const plain: PaneInsets = { left: 12, top: 44, right: 12, bottom: 12, originX: 8, originY: 8 };
const barred: PaneInsets = { ...plain, bottom: 44 };

describe("后台窗格的留边", () => {
  test("借同一种外观（同样的状态条）的窗格量到的，不借最近量到的那个", () => {
    const memory = new PaneInsetsMemory();
    memory.measured("attention", barred);
    memory.measured("", plain);
    expect(memory.insetsFor(undefined, "attention")).toEqual(barred);
    expect(memory.insetsFor(undefined, "")).toEqual(plain);
  });

  test("自己量过且外观没变用自己的；外观变了（藏着时出现了状态条）改借同外观的", () => {
    const memory = new PaneInsetsMemory();
    memory.measured("attention", barred);
    const own = { chrome: "", insets: { ...plain, left: 13 } };
    expect(memory.insetsFor(own, "")).toEqual(own.insets);
    expect(memory.insetsFor(own, "attention")).toEqual(barred);
  });

  test("还没有同外观的量到：退回任一量到的，没有量过时为 undefined", () => {
    const memory = new PaneInsetsMemory();
    expect(memory.insetsFor(undefined, "")).toBeUndefined();
    memory.measured("", plain);
    expect(memory.insetsFor(undefined, "exit")).toEqual(plain);
  });
});
