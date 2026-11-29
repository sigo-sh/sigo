import { afterEach, describe, expect, test } from "vitest";

import type { ExternalRendererLook, ExternalTerminalRenderer } from "./index.ts";
import { FakeMirror } from "./testing/fake-mirror.ts";
import { mountForTest, nextFrame } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";

// 外部渲染器（SIGO-182，ADR-0018）：视图把一个按网格铺好的容器交给渲染器，自己不再绘制，只在外观、尺寸、焦点
// 变化时推一次外观。期望值来自测试主题与 mountForTest 的外观字面量，不由视图代码推导。

class RecordingRenderer implements ExternalTerminalRenderer {
  container: HTMLElement | undefined;
  looks: ExternalRendererLook[] = [];

  attach(container: HTMLElement) {
    this.container = container;
  }

  configure(look: ExternalRendererLook) {
    this.looks.push(look);
  }

  get last(): ExternalRendererLook | undefined {
    return this.looks.at(-1);
  }
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
});

async function mountWithRenderer() {
  const renderer = new RecordingRenderer();
  mounted = await mountForTest({ model: new FakeMirror(), renderer });
  return { renderer, mounted };
}

describe("外部渲染器", () => {
  test("把视图里的容器交给渲染器，按网格铺尺寸，视图自己不放画布", async () => {
    const { renderer, mounted: view } = await mountWithRenderer();
    expect(renderer.container).toBeDefined();
    expect(view.host.contains(renderer.container ?? null)).toBe(true);
    // 画布由渲染器在容器里建；视图自己的 2D 画布不上屏。
    expect(view.host.querySelector("canvas")).toBeNull();
    const { width, height } = view.view.cellSize;
    expect(renderer.container?.style.width).toBe(`${20 * width}px`);
    expect(renderer.container?.style.height).toBe(`${5 * height}px`);
  });

  test("推给渲染器的外观：网格、格子度量、主题色、光标样式与焦点", async () => {
    const { renderer, mounted: view } = await mountWithRenderer();
    const look = renderer.last;
    expect(look).toMatchObject({
      cols: 20,
      rows: 5,
      cellWidth: view.view.cellSize.width,
      cellHeight: view.view.cellSize.height,
      dpr: window.devicePixelRatio,
      fontFamily: "monospace",
      fontSize: 16,
      foreground: 0xf0f0f0,
      background: 0x101010,
      cursor: 0xf0f0f0,
      cursorStyle: "block",
      focused: false,
    });
    expect(look?.palette[1]).toBe(0xff0000);
    expect(look?.baseline).toBeGreaterThan(0);
    expect(look?.baseline).toBeLessThan(view.view.cellSize.height);
  });

  test("聚焦、改尺寸、换卡片表面、换光标样式都重推外观", async () => {
    const { renderer, mounted: view } = await mountWithRenderer();
    view.view.focus();
    await nextFrame();
    expect(renderer.last?.focused).toBe(true);
    view.view.resize(30, 8);
    expect(renderer.last).toMatchObject({ cols: 30, rows: 8 });
    expect(renderer.container?.style.width).toBe(`${30 * view.view.cellSize.width}px`);
    view.view.setSurface("#223344");
    expect(renderer.last?.background).toBe(0x223344);
    view.view.setAppearance({ cursorStyle: "bar" });
    expect(renderer.last?.cursorStyle).toBe("bar");
  });
});
