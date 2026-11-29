import { afterEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import { FakeMirror } from "./testing/fake-mirror.ts";
import {
  cellHasColor,
  cellIsBlank,
  mountForTest,
  nextFrame,
  TEST_THEME,
} from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";

// 外部屏幕镜像（终端 Host 路径，SIGO-179）：视图不解析 VT，画面只来自镜像；换主题只把主题色交给镜像；
// 输入层照常按镜像报的终端模式编码按键。替身镜像按「调色板序号 → 主题色」解析，与真镜像同一约定。

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

describe("外部屏幕镜像", () => {
  test("画面来自镜像，颜色按视图主题解析", async () => {
    const mirror = new FakeMirror();
    mounted = await mountForTest({ model: mirror });
    await nextFrame();
    expect(mirror.colors.at(-1)?.palette?.[1]).toBe(0xff0000);
    expect(cellHasColor(mounted.host, mounted.view, 0, 0, TEST_THEME.red)).toBe(true);
    expect(cellIsBlank(mounted.host, mounted.view, 1, 0)).toBe(true);
  });

  test("镜像内容变了，refresh 后下一帧画出", async () => {
    const mirror = new FakeMirror();
    mounted = await mountForTest({ model: mirror });
    await nextFrame();
    mirror.text = ["R", "RR", "", "", ""];
    mirror.markDirty();
    mounted.view.refresh();
    await nextFrame();
    expect(cellHasColor(mounted.host, mounted.view, 1, 1, TEST_THEME.red)).toBe(true);
  });

  test("换主题只把新主题色交给镜像，内容不丢", async () => {
    const mirror = new FakeMirror();
    mounted = await mountForTest({ model: mirror });
    await nextFrame();
    mounted.view.setAppearance({ theme: { ...TEST_THEME, red: "#00ff00" } });
    await nextFrame();
    expect(mirror.colors.at(-1)?.palette?.[1]).toBe(0x00ff00);
    expect(cellHasColor(mounted.host, mounted.view, 0, 0, "#00ff00")).toBe(true);
  });

  test("输入层按镜像报的应用光标模式编码方向键", async () => {
    const mirror = new FakeMirror();
    mounted = await mountForTest({ model: mirror });
    mounted.view.focus();
    await userEvent.keyboard("{ArrowUp}");
    mirror.applicationCursor = true;
    await userEvent.keyboard("{ArrowUp}");
    expect(mounted.inputs.map((input) => input.data)).toEqual(["\x1b[A", "\x1bOA"]);
  });

  test("回看历史时镜像的历史增长（SIGO-181），refresh 后视口下移，看着的还是同一段", async () => {
    const mirror = new FakeMirror();
    mirror.history = 100;
    mounted = await mountForTest({ model: mirror });
    await nextFrame();
    mounted.view.refresh();
    mounted.view.scrollTo(30);
    mirror.history = 112;
    mounted.view.refresh();
    expect(mounted.view.getScroll()).toEqual({ offset: 42, scrollbackLength: 112 });
    mounted.view.scrollTo(0);
    mirror.history = 120;
    mounted.view.refresh();
    expect(mounted.view.getScroll().offset).toBe(0);
  });
});
