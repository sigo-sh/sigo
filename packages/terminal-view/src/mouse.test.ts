import { afterEach, describe, expect, test } from "vitest";

import { mountForTest } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";
import { canvasOf, cellPoint, click, drag, mouseAt } from "./testing/pointer.ts";

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

function wheelAt(m: Mounted, col: number, row: number, lines: number, shiftKey = false) {
  const point = cellPoint(m, col, row);
  const event = new WheelEvent("wheel", {
    deltaY: lines * m.view.cellSize.height,
    deltaMode: WheelEvent.DOM_DELTA_PIXEL,
    clientX: point.x,
    clientY: point.y,
    shiftKey,
    bubbles: true,
    cancelable: true,
  });
  canvasOf(m).dispatchEvent(event);
  return event;
}

function history(m: Mounted) {
  m.view.write(Array.from({ length: 30 }, (_, index) => `L${index}`).join("\r\n"));
}

describe("鼠标上报", () => {
  test("画面缩小一半后，点击仍上报原终端的第三列第二行", async () => {
    mounted = await mountForTest({ externalScroll: true });
    mounted.host.style.transformOrigin = "top left";
    mounted.host.style.transform = "scale(0.5)";
    mounted.view.write("\x1b[?1000h\x1b[?1006h");
    const canvas = canvasOf(mounted);
    const rect = canvas.getBoundingClientRect();
    const point = {
      x: rect.left + mounted.view.cellSize.width * 2.5 * 0.5,
      y: rect.top + mounted.view.cellSize.height * 1.5 * 0.5,
    };
    mouseAt(canvas, "mousedown", point, { button: 0 });
    mouseAt(canvas, "mouseup", point, { button: 0 });
    expect(mounted.inputs).toEqual([
      { kind: "mouse", data: "\x1b[<0;3;2M" },
      { kind: "mouse", data: "\x1b[<0;3;2m" },
    ]);
  });

  test("SGR 编码：点击发按下与松开，坐标从 1 起", async () => {
    mounted = await mountForTest();
    mounted.view.write("\x1b[?1000h\x1b[?1006h");
    click(mounted, 2, 1);
    expect(mounted.inputs).toEqual([
      { kind: "mouse", data: "\x1b[<0;3;2M" },
      { kind: "mouse", data: "\x1b[<0;3;2m" },
    ]);
    expect(mounted.view.getSelection()).toBe("");
  });

  test("SGR 编码：右键、修饰键与滚轮", async () => {
    mounted = await mountForTest();
    mounted.view.write("\x1b[?1000h\x1b[?1006h");
    const canvas = canvasOf(mounted);
    const point = cellPoint(mounted, 0, 0);
    const down = mouseAt(canvas, "mousedown", point, { button: 2, ctrlKey: true });
    mouseAt(canvas, "mouseup", point, { button: 2, ctrlKey: true });
    // 程序接管右键：不弹浏览器菜单。
    const menu = mouseAt(canvas, "contextmenu", point, { button: 2 });
    wheelAt(mounted, 4, 2, -2);
    wheelAt(mounted, 4, 2, 1);
    expect(down.defaultPrevented).toBe(true);
    expect(menu.defaultPrevented).toBe(true);
    expect(mounted.inputs.map((input) => input.data)).toEqual([
      "\x1b[<18;1;1M",
      "\x1b[<18;1;1m",
      "\x1b[<64;5;3M",
      "\x1b[<64;5;3M",
      "\x1b[<65;5;3M",
    ]);
  });

  test("默认（X10 字节）编码：按下与松开", async () => {
    mounted = await mountForTest();
    mounted.view.write("\x1b[?1000h");
    click(mounted, 2, 1);
    expect(mounted.inputs).toEqual([
      { kind: "mouse", data: '\x1b[M #"' },
      { kind: "mouse", data: '\x1b[M##"' },
    ]);
  });

  test("按键拖动模式（1002）上报按住时的移动，普通模式（1000）不报", async () => {
    mounted = await mountForTest();
    mounted.view.write("\x1b[?1000h\x1b[?1006h");
    drag(mounted, [0, 0], [3, 0]);
    expect(mounted.inputs.map((input) => input.data)).toEqual(["\x1b[<0;1;1M", "\x1b[<0;4;1m"]);
    mounted.inputs.length = 0;
    mounted.view.write("\x1b[?1002h");
    drag(mounted, [0, 0], [3, 0]);
    expect(mounted.inputs.map((input) => input.data)).toEqual([
      "\x1b[<0;1;1M",
      "\x1b[<32;4;1M",
      "\x1b[<0;4;1m",
    ]);
  });

  test("任意移动模式（1003）不按键也上报移动", async () => {
    mounted = await mountForTest();
    mounted.view.write("\x1b[?1003h\x1b[?1006h");
    mouseAt(canvasOf(mounted), "mousemove", cellPoint(mounted, 5, 2));
    expect(mounted.inputs.map((input) => input.data)).toEqual(["\x1b[<35;6;3M"]);
  });

  test("按住 Shift 绕过上报，走本地选区", async () => {
    mounted = await mountForTest();
    mounted.view.write("hello\x1b[?1000h\x1b[?1006h");
    drag(mounted, [0, 0], [4, 0], { shiftKey: true });
    expect(mounted.inputs).toEqual([]);
    expect(mounted.view.getSelection()).toBe("hello");
  });

  test("关闭上报后恢复本地选区与滚动", async () => {
    mounted = await mountForTest();
    history(mounted);
    mounted.view.write("\x1b[?1000h\x1b[?1006h");
    wheelAt(mounted, 0, 0, -2);
    expect(mounted.view.getScroll().offset).toBe(0);
    mounted.view.write("\x1b[?1000l\x1b[?1006l");
    mounted.inputs.length = 0;

    wheelAt(mounted, 0, 0, -2);
    drag(mounted, [0, 0], [2, 0]);

    expect(mounted.inputs).toEqual([]);
    expect(mounted.view.getScroll().offset).toBe(2);
    expect(mounted.view.getSelection()).toBe("L23");
  });
});
