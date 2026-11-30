import { afterEach, describe, expect, test } from "vitest";

import { mountForTest, nextFrame } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";

// kitty 图片（SIGO-193）：Host 的放置帧与像素帧到镜像，视图在画布上方按自己的格子摆一层图片。
// 期望值按视图的 cellSize 与手写的放置（第几行、第几列、占几格）推出，不读被测代码的换算。

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

/** 一个 2×1 的 RGBA 图片（红、绿），按 `c`×`r` 格放在光标处。 */
const image = (id: number, c: number, r: number) =>
  `\x1b_Gi=${id},a=T,f=32,s=2,v=1,c=${c},r=${r},q=2;/wAA/wD/AP8=\x1b\\`;

function images(m: Mounted) {
  return [...m.host.querySelectorAll<HTMLCanvasElement>("[data-terminal-images] canvas")];
}

describe("kitty 图片图层", () => {
  test("放置画在对应格子上，尺寸按格数随视图的格子换算；像素来自 Host", async () => {
    mounted = await mountForTest({ cols: 20, rows: 6 });
    await mounted.write(`\r\n  ${image(7, 3, 2)}`);
    await nextFrame();
    const [canvas] = images(mounted);
    if (!canvas) throw new Error("没有图片");
    const { width, height } = mounted.view.cellSize;
    expect(parseFloat(canvas.style.left)).toBeCloseTo(2 * width, 3);
    expect(parseFloat(canvas.style.top)).toBeCloseTo(1 * height, 3);
    expect(parseFloat(canvas.style.width)).toBeCloseTo(3 * width, 3);
    expect(parseFloat(canvas.style.height)).toBeCloseTo(2 * height, 3);
    const context = canvas.getContext("2d");
    const left = context?.getImageData(0, 0, 1, 1).data;
    const right = context?.getImageData(canvas.width - 1, 0, 1, 1).data;
    expect([...(left ?? [])]).toEqual([255, 0, 0, 255]);
    expect([...(right ?? [])]).toEqual([0, 255, 0, 255]);
  });

  test("整组新图片超出预留时保留原图层，释放预算后重试同版本", async () => {
    let limit = 2;
    mounted = await mountForTest({
      cols: 20,
      rows: 6,
      allowImagePixels: (pixels: number) => pixels <= limit,
    });
    await mounted.write(image(3, 2, 1));
    await nextFrame();
    const [first] = images(mounted);
    expect(first).toBeDefined();
    await mounted.write(image(4, 2, 1));
    await nextFrame();
    expect(images(mounted)).toEqual([first]);
    expect(mounted.view.imageVersion).toBeUndefined();
    limit = 4;
    mounted.view.refresh();
    await nextFrame();
    expect(images(mounted)).toHaveLength(2);
    expect(mounted.view.imageVersion).toEqual(expect.any(Number));
  });

  test("删掉图片后图层清空；回看历史时图片随屏幕下移", async () => {
    mounted = await mountForTest({ cols: 20, rows: 4 });
    await mounted.write(`${image(3, 2, 1)}\r\n` + "x\r\n".repeat(4));
    await nextFrame();
    // 4 行新输出把放图的那行顶出视口一行以上：图片已不在屏幕上。
    expect(images(mounted)).toHaveLength(0);

    await mounted.write(`\x1b[H${image(4, 2, 1)}`);
    await nextFrame();
    expect(images(mounted)).toHaveLength(1);
    mounted.view.scrollTo(1);
    await nextFrame();
    const { height } = mounted.view.cellSize;
    expect(parseFloat(images(mounted)[0]?.style.top ?? "")).toBeCloseTo(height, 3);

    await mounted.write("\x1b_Ga=d,d=A,q=2\x1b\\");
    await nextFrame();
    expect(images(mounted)).toHaveLength(0);
  });
});
