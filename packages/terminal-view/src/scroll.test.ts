import { ScreenMirror } from "@sigo/terminal-host/client";
import { afterEach, describe, expect, test } from "vitest";
import { userEvent } from "vitest/browser";

import type { TerminalScroll } from "./index.ts";
import { mountForTest, nextFrame } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";
import { canvasOf } from "./testing/pointer.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

/** 30 行编号输出写进 5 行终端：25 行进入回看历史。 */
async function fillHistory(mounted: Mounted) {
  const lines = Array.from({ length: 30 }, (_, index) => `L${String(index).padStart(2, "0")}`);
  await mounted.write(lines.join("\r\n"));
}

function wheel(mounted: Mounted, lines: number) {
  const canvas = mounted.renderer.container;
  if (!canvas) throw new Error("视图没有画面容器");
  const event = new WheelEvent("wheel", {
    deltaY: lines * mounted.view.cellSize.height,
    deltaMode: WheelEvent.DOM_DELTA_PIXEL,
    bubbles: true,
    cancelable: true,
  });
  canvas.dispatchEvent(event);
  return event;
}

/** 视口顶部推给渲染器的回看历史文字（贴底时为空）。 */
function topHistory(mounted: Mounted) {
  return mounted.renderer.layer?.history?.text ?? "";
}

function wheelKeys(mounted: Mounted) {
  return mounted.rawInputs
    .filter(({ kind, key }) => kind === "wheel" && key?.action === "press")
    .map(({ key }) => key?.code);
}

describe("滚动历史", () => {
  test("旧 Host 的帧没有键盘模式时，禁用本地回看但保留普通终端输入", async () => {
    const mirror = new ScreenMirror(20, 5);
    mirror.apply({
      kind: "history",
      cols: 20,
      rows: 5,
      first: 0,
      oldest: 0,
      end: 1,
      reset: true,
      page: false,
      lines: [[]],
    });
    mirror.apply({
      kind: "snapshot",
      cols: 20,
      rows: 5,
      cursor: { x: 0, y: 0, visible: true, style: "block" },
      modes: 0,
      lines: [],
    });
    mounted = await mountForTest({ model: mirror, cols: 20, rows: 5 });
    expect(mounted.view.historyScrollBlocked).toBe("unknown-keyboard");
    expect(mounted.view.getScroll()).toEqual({ offset: 0, scrollbackLength: 0 });
    expect(wheel(mounted, -2).defaultPrevented).toBe(true);
    expect(mounted.rawInputs).toEqual([]);
    mounted.view.focus();
    await userEvent.keyboard("a");
    expect(mounted.inputs).toEqual([{ kind: "key", data: "a" }]);
  });

  test("主屏进入增强模式后，滚轮交程序且本地历史停在底部，弹栈后恢复", async () => {
    mounted = await mountForTest({ externalScroll: true });
    await fillHistory(mounted);
    mounted.view.scrollTo(3);
    await mounted.write("\x1b[>3u");
    expect(mounted.view.historyScrollBlocked).toBe("enhanced-keyboard");
    expect(mounted.view.getScroll()).toEqual({ offset: 0, scrollbackLength: 0 });
    expect(wheel(mounted, -2).defaultPrevented).toBe(true);
    expect(wheelKeys(mounted)).toEqual(["ArrowUp", "ArrowUp"]);
    expect(mounted.rawInputs.map(({ key }) => key?.action)).toEqual([
      "press",
      "release",
      "press",
      "release",
    ]);
    mounted.view.scrollTo(5);
    expect(mounted.view.getScroll().offset).toBe(0);
    await mounted.write("\x1b[<u");
    expect(mounted.view.historyScrollBlocked).toBeUndefined();
    expect(mounted.view.getScroll()).toEqual({ offset: 0, scrollbackLength: 25 });
  });

  test("物理方向键按住时，滚轮沿用已送出的按键归属直到真实松开", async () => {
    mounted = await mountForTest({ initial: "\x1b[>11u" });
    mounted.view.focus();
    const input = document.activeElement;
    if (!input) throw new Error("找不到终端输入框");
    const up = { key: "ArrowUp", code: "ArrowUp", cancelable: true };
    input.dispatchEvent(new KeyboardEvent("keydown", up));
    wheel(mounted, -1);
    input.dispatchEvent(new KeyboardEvent("keyup", up));
    expect(mounted.rawInputs.map(({ kind, key }) => [kind, key?.action])).toEqual([
      ["key", "press"],
      ["wheel", "repeat"],
      ["key", "release"],
    ]);
  });

  test("恢复保留视图时扣住快照，旧备用屏和迟到增量均不能决定滚轮路由", async () => {
    mounted = await mountForTest({ externalScroll: true, initial: "\x1b[?1049h\x1b[>11u" });
    expect(mounted.view.alternateScreen).toBe(true);
    mounted.view.setVisible(false);
    mounted.expectModeSnapshot();
    mounted.view.setVisible(true);
    expect(mounted.view.historyScrollBlocked).toBe("mode-sync");
    expect(wheel(mounted, -1).defaultPrevented).toBe(true);
    expect(mounted.rawInputs).toEqual([]);

    await mounted.write("\x1b[?1049l");
    expect(mounted.view.historyScrollBlocked).toBe("mode-sync");
    expect(wheel(mounted, -1).defaultPrevented).toBe(true);
    expect(mounted.rawInputs).toEqual([]);

    // 模拟延迟的 Host 快照到达：当前主屏是传统模式，可把滚轮交给本地视口。
    await mounted.resize(21, 5);
    expect(mounted.view.historyScrollBlocked).toBeUndefined();
    expect(wheel(mounted, -1).defaultPrevented).toBe(false);
  });

  test("外部滚动区域接管历史滚轮，新增历史仍通知宿主更新滚动范围", async () => {
    mounted = await mountForTest({ externalScroll: true });
    const scrolls: TerminalScroll[] = [];
    mounted.view.on("scroll", (scroll) => scrolls.push(scroll));
    await fillHistory(mounted);
    expect(scrolls.at(-1)).toEqual({ offset: 0, scrollbackLength: 25 });
    const event = wheel(mounted, -3);
    expect(event.defaultPrevented).toBe(false);
    expect(mounted.view.getScroll().offset).toBe(0);
    mounted.view.scrollTo(3);
    expect(mounted.view.getScroll().offset).toBe(3);
  });

  test("外部滚动不吞全屏程序滚轮，Shift 明确留给本地平移", async () => {
    mounted = await mountForTest({ externalScroll: true });
    await mounted.write("\x1b[?1049h");
    expect(mounted.view.alternateScreen).toBe(true);
    expect(wheel(mounted, -2).defaultPrevented).toBe(true);
    const canvas = canvasOf(mounted);
    const local = new WheelEvent("wheel", {
      deltaY: -100,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    canvas.dispatchEvent(local);
    expect(local.defaultPrevented).toBe(false);
    expect(wheelKeys(mounted)).toEqual(["ArrowUp", "ArrowUp"]);
  });

  test("滚轮向上回看：视口离底部的行数增加，画面换成更早的行，并发出滚动事件", async () => {
    mounted = await mountForTest();
    await fillHistory(mounted);
    await nextFrame();
    expect(mounted.view.getScroll()).toEqual({ offset: 0, scrollbackLength: 25 });
    const scrolls: TerminalScroll[] = [];
    mounted.view.on("scroll", (scroll) => scrolls.push(scroll));
    expect(topHistory(mounted)).toBe("");

    const event = wheel(mounted, -3);
    await nextFrame();

    expect(event.defaultPrevented).toBe(true);
    expect(mounted.view.getScroll()).toEqual({ offset: 3, scrollbackLength: 25 });
    expect(scrolls).toEqual([{ offset: 3, scrollbackLength: 25 }]);
    // 视口顶部三行换成历史里最近的三行（L22–L24）。
    expect(topHistory(mounted)).toBe("L22L23L24");

    wheel(mounted, 3);
    await nextFrame();
    expect(mounted.view.getScroll().offset).toBe(0);
    expect(topHistory(mounted)).toBe("");
  });

  test("浏览器真实滚轮事件同样回看历史", async () => {
    mounted = await mountForTest();
    await fillHistory(mounted);
    const canvas = mounted.renderer.container;
    if (!canvas) throw new Error("视图没有画面容器");
    await userEvent.wheel(canvas, { delta: { y: -mounted.view.cellSize.height * 4 } });
    await expect.poll(() => mounted?.view.getScroll().offset).toBeGreaterThan(0);
  });

  test("不足一行的滚轮增量累积起来再滚", async () => {
    mounted = await mountForTest();
    await fillHistory(mounted);
    wheel(mounted, -0.5);
    expect(mounted.view.getScroll().offset).toBe(0);
    wheel(mounted, -0.5);
    expect(mounted.view.getScroll().offset).toBe(1);
  });

  test("滚动位置可设，超出范围时夹到历史两端", async () => {
    mounted = await mountForTest();
    await fillHistory(mounted);
    const scrolls: number[] = [];
    mounted.view.on("scroll", ({ offset }) => scrolls.push(offset));

    mounted.view.scrollTo(10);
    expect(mounted.view.getScroll().offset).toBe(10);
    mounted.view.scrollTo(999);
    expect(mounted.view.getScroll().offset).toBe(25);
    mounted.view.scrollTo(-4);
    expect(mounted.view.getScroll().offset).toBe(0);
    mounted.view.scrollTo(0);
    expect(scrolls).toEqual([10, 25, 0]);
  });

  test("回看时新输出不把视口拉回底部", async () => {
    mounted = await mountForTest();
    await fillHistory(mounted);
    mounted.view.scrollTo(5);
    await mounted.write("\r\nnew1\r\nnew2");
    expect(mounted.view.getScroll()).toEqual({ offset: 7, scrollbackLength: 27 });
  });

  test("全屏程序里滚轮换成方向键送给程序，不动视口；输入标为 wheel，与按键区分", async () => {
    mounted = await mountForTest();
    await fillHistory(mounted);
    await mounted.write("\x1b[?1049h");
    wheel(mounted, -2);
    wheel(mounted, 1);
    expect(wheelKeys(mounted)).toEqual(["ArrowUp", "ArrowUp", "ArrowDown"]);
    expect(mounted.view.getScroll().offset).toBe(0);
  });
});
