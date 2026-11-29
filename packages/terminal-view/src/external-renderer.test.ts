import { afterEach, describe, expect, test } from "vitest";

import type {
  ExternalRendererLook,
  ExternalRendererOverlay,
  ExternalTerminalRenderer,
} from "./index.ts";
import { FakeMirror } from "./testing/fake-mirror.ts";
import { mountForTest, nextFrame } from "./testing/fixture.ts";
import type { Mounted } from "./testing/fixture.ts";
import { compose, resetSyntheticIme } from "./testing/ime.ts";
import { mouseAt } from "./testing/pointer.ts";

// 外部渲染器（SIGO-182，ADR-0018）：视图把一个按网格铺好的容器交给渲染器，自己不再绘制，只在外观、尺寸、焦点
// 变化时推一次外观。期望值来自测试主题与 mountForTest 的外观字面量，不由视图代码推导。

class RecordingRenderer implements ExternalTerminalRenderer {
  container: HTMLElement | undefined;
  looks: ExternalRendererLook[] = [];
  overlays: ExternalRendererOverlay[] = [];
  releases = 0;

  release() {
    this.releases += 1;
  }

  attach(container: HTMLElement) {
    this.container = container;
  }

  configure(look: ExternalRendererLook) {
    this.looks.push(look);
  }

  overlay(state: ExternalRendererOverlay) {
    this.overlays.push(state);
  }

  get layer(): ExternalRendererOverlay | undefined {
    return this.overlays.at(-1);
  }

  get last(): ExternalRendererLook | undefined {
    return this.looks.at(-1);
  }
}

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.cleanup();
  mounted = undefined;
  resetSyntheticIme();
});

async function mountWithRenderer(model = new FakeMirror()) {
  const renderer = new RecordingRenderer();
  mounted = await mountForTest({ model, renderer });
  return { renderer, mounted, model };
}

/** 外部渲染器的容器（指针坐标按它换算，与平时的画布同位置）。 */
function screenOf(renderer: RecordingRenderer): HTMLElement {
  if (!renderer.container) throw new Error("渲染器没有拿到容器");
  return renderer.container;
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

  test("格子度量由视图自己量，与同字体同字号的现有渲染器一致；换字号后重量", async () => {
    const reference = await mountForTest({ model: new FakeMirror() });
    const expected = reference.view.cellSize;
    reference.view.setAppearance({ fontSize: 24 });
    const larger = reference.view.cellSize;
    reference.cleanup();
    const { renderer, mounted: view } = await mountWithRenderer();
    expect(view.view.cellSize).toEqual(expected);
    view.view.setAppearance({ fontSize: 24 });
    expect(view.view.cellSize).toEqual(larger);
    expect(renderer.last).toMatchObject({ cellWidth: larger.width, cellHeight: larger.height });
  });

  test("隐藏且不保留画布时请渲染器释放画布，显示时重推外观建回来", async () => {
    const { renderer, mounted: view } = await mountWithRenderer();
    view.view.setVisible(false);
    expect(renderer.releases).toBe(0);
    view.view.setRetainCanvas(false);
    expect(renderer.releases).toBe(1);
    const looks = renderer.looks.length;
    view.view.setVisible(true);
    expect(renderer.looks.length).toBe(looks + 1);
    expect(renderer.last).toMatchObject({ cols: 20, rows: 5 });
  });

  test("外观带上光标闪烁与选区色（主题没给时取 CanvasRenderer 的默认值）", async () => {
    const { renderer, mounted: view } = await mountWithRenderer();
    expect(renderer.last).toMatchObject({
      cursorBlink: false,
      selectionBackground: 0xd4d4d4,
      selectionForeground: 0x1e1e1e,
    });
    view.view.setAppearance({
      cursorBlink: true,
      theme: {
        background: "#101010",
        selectionBackground: "#335577",
        selectionForeground: "#ffeedd",
      },
    });
    expect(renderer.last).toMatchObject({
      cursorBlink: true,
      selectionBackground: 0x335577,
      selectionForeground: 0xffeedd,
    });
  });
});

// 交互图层（SIGO-185）：选区、链接、滚动条、预编辑与回看历史的状态仍归视图（指针层、输入层），画面交给外部
// 渲染器；视图每次变化后把整份图层推给它。期望值来自操作的格子坐标与测试字面量。
describe("外部渲染器的交互图层", () => {
  test("Host 帧移动光标后，refresh 当场把输入框挪到新光标格（不等下一帧）", async () => {
    const { model, mounted: view } = await mountWithRenderer();
    view.view.focus();
    model.cursor = { x: 7, y: 2, visible: true };
    view.view.refresh();
    const textarea = view.host.querySelector("textarea");
    const screen = view.host.querySelector("[data-terminal-view] > div");
    if (!textarea || !screen) throw new Error("缺输入框或画面容器");
    const { width, height } = view.view.cellSize;
    const left = textarea.getBoundingClientRect().left - screen.getBoundingClientRect().left;
    const top = textarea.getBoundingClientRect().top - screen.getBoundingClientRect().top;
    expect(Math.round(left)).toBe(Math.round(7 * width));
    expect(Math.round(top)).toBe(Math.round(2 * height));
  });

  test("拖选的选区以视口坐标推给渲染器，单击清除后推空", async () => {
    const { renderer, mounted: view } = await mountWithRenderer();
    const screen = screenOf(renderer);
    const at = (col: number, row: number) => {
      const rect = screen.getBoundingClientRect();
      const { width, height } = view.view.cellSize;
      return { x: rect.left + (col + 0.5) * width, y: rect.top + (row + 0.5) * height };
    };
    mouseAt(screen, "mousedown", at(2, 1));
    mouseAt(document, "mousemove", at(5, 3), { buttons: 1 });
    mouseAt(document, "mouseup", at(5, 3));
    await nextFrame();
    expect(renderer.layer?.selection).toEqual({ startRow: 1, startCol: 2, endRow: 3, endCol: 5 });
    mouseAt(screen, "mousedown", at(0, 0));
    mouseAt(document, "mouseup", at(0, 0));
    await nextFrame();
    expect(renderer.layer?.selection).toBeNull();
  });

  test("回看历史时推可见的历史行（已解析颜色）与滚动条；回到底部后历史为空", async () => {
    const model = new FakeMirror();
    model.history = 10;
    const { renderer, mounted: view } = await mountWithRenderer(model);
    view.view.scrollTo(3);
    await nextFrame();
    const layer = renderer.layer;
    // 视口顶部 3 行是历史，每格 3 个字；历史行是替身的第 0 行（「R」，红字）。
    expect(layer?.history?.rows).toBe(3);
    expect(layer?.history?.cells.length).toBe(3 * 20 * 3);
    expect(layer?.history?.cells[0]).toBe(0xff0000);
    // 第一格：无样式、1 格宽、1 个字。
    expect(layer?.history?.cells[2]).toBe((1 << 8) | (1 << 16));
    expect(layer?.history?.text).toBe("RRR");
    expect(layer?.scrollbar).toMatchObject({ opacity: 1, scrolled: true });
    view.view.scrollTo(0);
    await nextFrame();
    expect(renderer.layer?.history).toBeNull();
  });

  test("组合中把预编辑串按格排在光标处推给渲染器，宽字符占 2 格，确认后清空", async () => {
    const model = new FakeMirror();
    model.cursor = { x: 3, y: 1, visible: true };
    const { renderer, mounted: view } = await mountWithRenderer(model);
    view.view.focus();
    await compose("中a");
    await nextFrame();
    // 每个字素 [列, 行, 宽度 | 选中 << 8 | 字数 << 16]：「中」从 (3, 1) 起占 2 格，「a」在 (5, 1)。
    expect(Array.from(renderer.layer?.preedit?.cells ?? [])).toEqual([
      3,
      1,
      2 | (1 << 16),
      5,
      1,
      1 | (1 << 16),
    ]);
    expect(renderer.layer?.preedit?.text).toBe("中a");
    // 画面里不再有 DOM 预编辑覆盖层的格子（由渲染器画）。
    expect(view.host.querySelectorAll("[aria-hidden] span")).toHaveLength(0);
  });

  test("预测回显（SIGO-191）随图层推给渲染器：按格编码、带预测光标；回看中不推，撤空后为 null", async () => {
    const model = new FakeMirror();
    model.history = 10;
    const { renderer, mounted: view } = await mountWithRenderer(model);
    view.view.setPrediction({
      cells: [
        { col: 4, row: 2, text: "l" },
        { col: 5, row: 2, text: "s" },
      ],
      cursor: { col: 6, row: 2 },
    });
    // 每个字 [列, 行, 宽度 | 字数 << 16]，与预编辑同一套编码。
    expect(Array.from(renderer.layer?.prediction?.cells ?? [])).toEqual([
      4,
      2,
      1 | (1 << 16),
      5,
      2,
      1 | (1 << 16),
    ]);
    expect(renderer.layer?.prediction?.text).toBe("ls");
    expect(renderer.layer?.prediction?.cursor).toEqual({ col: 6, row: 2 });
    view.view.scrollTo(3);
    await nextFrame();
    expect(renderer.layer?.prediction).toBeNull();
    view.view.scrollTo(0);
    await nextFrame();
    expect(renderer.layer?.prediction?.text).toBe("ls");
    view.view.setPrediction(null);
    expect(renderer.layer?.prediction).toBeNull();
  });
});
