// 指针交互（SIGO-152）：拖选与复制、右键菜单、链接、鼠标上报、滚动条。
//
// 选区管理器复用结论：自写，不用 ghostty-web 0.4.0 的 SelectionManager，也不包适配器。
// - 它构造时在 document 上挂的 mousedown 是匿名函数，dispose 摘不掉；canvas 上的六个监听同样匿名。
//   每销毁一个视图就留下一个闭包，连带引用 wasm 终端与渲染器，工作台频繁开关终端会持续泄漏。
// - contextmenu 与复制失败回退都会借用并挪动输入框（改成 position: fixed、改 value、聚焦），
//   直接破坏「唯一隐藏输入框跟随光标格」（ADR-0013）和 SIGO-151 的预编辑定位。
// - 程序开启鼠标上报后本地选区必须让路，它没有开关，只能在捕获阶段抢事件，和它的 document 监听互相打架。
// - 它真正有价值的部分（两端坐标、取文本、视口换算）不到两百行；渲染器只经四个方法读选区，
//   自写的选区模型按同样形状交给 `renderer.setSelectionManager` 即可，不必构造它。
import type { CanvasRenderer, SelectionManager } from "ghostty-web";

import type { TerminalModel } from "../model.ts";
import type { TerminalMouseEvent } from "../view-api.ts";
import type { CellPoint } from "./cells.ts";
import { ContextMenuPrep } from "./context-menu.ts";
import { LinkHover } from "./link-hover.ts";
import type { ViewportLink } from "./link-hover.ts";
import { encodeMouse, mouseModes, reportsMouse } from "./mouse-report.ts";
import type { MouseReport } from "./mouse-report.ts";
import { isMacPlatform } from "./platform.ts";
import { offsetForDrag, offsetForTrackClick, onThumb, scrollbarGeometry } from "./scrollbar.ts";
import type { ScrollbarGeometry } from "./scrollbar.ts";
import { Selection } from "./selection.ts";
import type { ViewportSelection } from "./selection.ts";

export interface PointerHost {
  readonly root: HTMLElement;
  /** 上屏的画面元素（CanvasRenderer 的画布，或外部渲染器的容器）：只用来挂指针事件、换算坐标。 */
  readonly canvas: HTMLElement;
  /** 输入层的唯一焦点元素。 */
  readonly input: HTMLElement;
  readonly renderer: CanvasRenderer;
  terminal(): TerminalModel;
  offset(): number;
  setOffset(offset: number): void;
  rows(): number;
  cols(): number;
  focusInput(): void;
  /** 重新按光标格摆放输入框。 */
  placeCaret(): void;
  requestRender(): void;
  emitSelection(text: string): void;
  /**
   * 鼠标上报，算用户输入：本地编码的字节（视图自己编码时用），以及同一次上报的语义化事件
   * （SIGO-186，交给终端 Host 编码时用）。本地编码超出坐标范围时字节为 null。
   */
  emitMouse(data: string | null, event: TerminalMouseEvent): void;
}

type Drag =
  | {
      readonly kind: "select";
      /** 按下前是否已有选区：单击清除时据此决定要不要发空选区事件。 */
      readonly hadSelection: boolean;
      moved: boolean;
    }
  | { readonly kind: "report"; readonly button: number }
  | {
      readonly kind: "scrollbar";
      readonly geometry: ScrollbarGeometry;
      readonly startY: number;
      readonly startOffset: number;
    };

/** 把像素位置夹到第 `index` 格内（与按格子算出的坐标一致）。 */
function withinCell(offset: number, cell: number, index: number): number {
  return Math.min(Math.max(offset, index * cell), (index + 1) * cell - 0.001);
}

/** 本地上报的按钮号 → 语义化事件的按钮（3 = 移动时没按键）。 */
const MOUSE_BUTTONS: Readonly<Record<number, TerminalMouseEvent["button"]>> = {
  0: "left",
  1: "middle",
  2: "right",
  64: "wheelUp",
  65: "wheelDown",
};

// 滚轮换成上报时，一次滚动最多报几下（与全屏程序里换方向键的上限一致）。
const MAX_WHEEL_REPORTS = 5;
// 拖选越过上下边缘时每隔多久滚一行。
const AUTO_SCROLL_INTERVAL_MS = 50;

export class PointerController {
  readonly #host: PointerHost;
  readonly #selection: Selection;
  readonly #menu: ContextMenuPrep;
  readonly #links: LinkHover;
  #drag: Drag | null = null;
  #pointerInside = false;
  #scrollbarShown = false;
  #autoScroll: { timer: ReturnType<typeof setInterval>; direction: -1 | 1 } | null = null;

  constructor(host: PointerHost) {
    this.#host = host;
    this.#selection = new Selection({
      terminal: () => host.terminal(),
      offset: () => host.offset(),
      rows: () => host.rows(),
      cols: () => host.cols(),
    });
    // 渲染器只调用 hasSelection / getSelectionCoords / getDirtySelectionRows / clearDirtySelectionRows。
    host.renderer.setSelectionManager(this.#selection.renderTarget as unknown as SelectionManager);
    this.#links = new LinkHover({
      root: host.root,
      renderer: host.renderer,
      terminal: () => host.terminal(),
      offset: () => host.offset(),
      requestRender: () => host.requestRender(),
    });
    this.#menu = new ContextMenuPrep({
      root: host.root,
      input: host.input,
      restoreCaret: () => host.placeCaret(),
    });
    host.canvas.addEventListener("mousedown", this.#onMouseDown);
    host.canvas.addEventListener("mousemove", this.#onHover);
    host.root.addEventListener("contextmenu", this.#onContextMenu);
    host.root.addEventListener("mouseenter", this.#onEnter);
    host.root.addEventListener("mouseleave", this.#onLeave);
    host.input.addEventListener("copy", this.#onCopy);
  }

  /** 右键菜单准备期间输入框停在鼠标处，视图不要按光标格挪它。 */
  get holdsCaret(): boolean {
    return this.#menu.active;
  }

  getSelection(): string {
    return this.#selection.text();
  }

  clearSelection(): void {
    if (!this.#selection.hasSelection()) return;
    this.#selection.clear();
    this.#host.requestRender();
    this.#host.emitSelection("");
  }

  /**
   * 滚轮：程序开了鼠标上报且没按 Shift 时编码成滚轮上报并返回 true，视图不再滚动或换方向键。
   * `lines` 是已换算的整行数，负数向上。
   */
  wheel(event: WheelEvent, lines: number): boolean {
    if (event.shiftKey || !this.#reporting()) return false;
    const button = lines < 0 ? 64 : 65;
    for (let index = 0; index < Math.min(Math.abs(lines), MAX_WHEEL_REPORTS); index++) {
      this.#report(event, "press", button);
    }
    return true;
  }

  /**
   * 每帧问一次滚动条：有回看历史、不在全屏程序里，且指针在视图上、正在回看或正在拖动时显示。
   * 从显示变成隐藏时，竖条盖住的格子要整帧重画（`repaint`）。
   */
  scrollbarFrame(): { opacity: number; repaint: boolean } {
    const terminal = this.#host.terminal();
    const shown =
      terminal.getScrollbackLength() > 0 &&
      !terminal.isAlternateScreen() &&
      (this.#pointerInside || this.#host.offset() > 0 || this.#drag?.kind === "scrollbar");
    const repaint = this.#scrollbarShown && !shown;
    this.#scrollbarShown = shown;
    return { opacity: shown ? 1 : 0, repaint };
  }

  /** 外部渲染器要画的指针状态（SIGO-185）：视口坐标的选区与悬停链接。 */
  layers(): { selection: ViewportSelection | null; link: ViewportLink | null } {
    return {
      selection: this.#selection.renderTarget.getSelectionCoords(),
      link: this.#links.hovered,
    };
  }

  /** 写入终端输出；顺带记下 OSC 8 链接的位置。 */
  write(data: Uint8Array | string): void {
    this.#links.write(data);
  }

  /** 视口滚动后悬停的链接位置失效，等下一次移动再算。 */
  onScroll(): void {
    this.#links.hover(null);
  }

  /** 终端状态被重建或改尺寸：旧坐标不再可信。 */
  reset(): void {
    this.clearSelection();
    this.#links.reset();
  }

  dispose(): void {
    this.#endDrag();
    this.#menu.dispose();
    this.#host.canvas.removeEventListener("mousedown", this.#onMouseDown);
    this.#host.canvas.removeEventListener("mousemove", this.#onHover);
    this.#host.root.removeEventListener("contextmenu", this.#onContextMenu);
    this.#host.root.removeEventListener("mouseenter", this.#onEnter);
    this.#host.root.removeEventListener("mouseleave", this.#onLeave);
    this.#host.input.removeEventListener("copy", this.#onCopy);
  }

  #cellAt(event: MouseEvent): { col: number; row: number } {
    const rect = this.#host.canvas.getBoundingClientRect();
    const { width, height } = this.#host.renderer.getMetrics();
    const col = Math.floor((event.clientX - rect.left) / width);
    const row = Math.floor((event.clientY - rect.top) / height);
    return {
      col: Math.max(0, Math.min(this.#host.cols() - 1, col)),
      row: Math.max(0, Math.min(this.#host.rows() - 1, row)),
    };
  }

  #pointAt(event: MouseEvent): CellPoint {
    const { col, row } = this.#cellAt(event);
    return this.#selection.toAbsolute(row, col);
  }

  #reporting(): boolean {
    return mouseModes(this.#host.terminal()).tracking !== "off";
  }

  #report(event: MouseEvent, action: MouseReport["action"], button: number) {
    const modes = mouseModes(this.#host.terminal());
    if (!reportsMouse(modes, action, button)) return;
    const { col, row } = this.#cellAt(event);
    const data = encodeMouse(modes, {
      action,
      button,
      col,
      row,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
    });
    this.#host.emitMouse(data, this.#mouseEvent(event, action, button, col, row));
  }

  /**
   * 同一次上报的语义化事件（SIGO-186）：网格内的 CSS 像素位置（夹到网格内，与格子坐标一致）与格子尺寸。
   * 修饰键与本地编码相同，只报 Alt 和 Ctrl（Shift 用来绕过上报走本地选区）。
   */
  #mouseEvent(
    event: MouseEvent,
    action: MouseReport["action"],
    button: number,
    col: number,
    row: number,
  ): TerminalMouseEvent {
    const rect = this.#host.canvas.getBoundingClientRect();
    const { width, height } = this.#host.renderer.getMetrics();
    const named = MOUSE_BUTTONS[button];
    return {
      action: action === "move" ? "motion" : action,
      ...(named && { button: named }),
      mods: (event.altKey ? 4 : 0) | (event.ctrlKey ? 2 : 0),
      x: withinCell(event.clientX - rect.left, width, col),
      y: withinCell(event.clientY - rect.top, height, row),
      cellWidth: width,
      cellHeight: height,
    };
  }

  #scrollbarAt(event: MouseEvent): ScrollbarGeometry | null {
    if (!this.#scrollbarShown) return null;
    const rect = this.#host.canvas.getBoundingClientRect();
    const geometry = scrollbarGeometry(
      rect.width,
      rect.height,
      this.#host.rows(),
      this.#host.terminal().getScrollbackLength(),
      this.#host.offset(),
    );
    return event.clientX - rect.left >= geometry.hitLeft ? geometry : null;
  }

  #onMouseDown = (event: MouseEvent) => {
    const scrollbar = event.button === 0 ? this.#scrollbarAt(event) : null;
    if (scrollbar) {
      event.preventDefault();
      const y = event.clientY - this.#host.canvas.getBoundingClientRect().top;
      if (!onThumb(scrollbar, y)) this.#host.setOffset(offsetForTrackClick(scrollbar, y));
      this.#startDrag({
        kind: "scrollbar",
        geometry: scrollbar,
        startY: event.clientY,
        startOffset: this.#host.offset(),
      });
      return;
    }
    if (!event.shiftKey && event.button <= 2 && this.#reporting()) {
      // 程序接管鼠标：不做本地选区；默认行为由视图根元素拦下，焦点照常落到输入框。
      event.preventDefault();
      this.#report(event, "press", event.button);
      this.#startDrag({ kind: "report", button: event.button });
      return;
    }
    const mac = isMacPlatform();
    // macOS 的 Ctrl + 左键就是右键：浏览器随后弹原生菜单，这里按右键准备，不打开链接也不起选区。
    if (event.button === 2 || (mac && event.button === 0 && event.ctrlKey)) {
      this.#menu.prepare(event, this.#selection.text());
      return;
    }
    if (event.button !== 0) return;
    const point = this.#pointAt(event);
    if ((event.metaKey || (!mac && event.ctrlKey)) && this.#links.open(point)) return;
    const hadSelection = this.#selection.text() !== "";
    if (event.detail === 2) this.#selection.selectWord(point);
    else if (event.detail >= 3) this.#selection.selectLine(point.row);
    else if (event.shiftKey && this.#selection.hasSelection()) this.#selection.extendTo(point);
    else this.#selection.set(point, point);
    this.#host.requestRender();
    this.#startDrag({ kind: "select", hadSelection, moved: event.detail >= 2 || event.shiftKey });
  };

  #startDrag(drag: Drag) {
    this.#endDrag();
    this.#drag = drag;
    const doc = this.#host.root.ownerDocument;
    doc.addEventListener("mousemove", this.#onDragMove);
    doc.addEventListener("mouseup", this.#onDragEnd);
  }

  #endDrag() {
    this.#stopAutoScroll();
    if (!this.#drag) return;
    this.#drag = null;
    const doc = this.#host.root.ownerDocument;
    doc.removeEventListener("mousemove", this.#onDragMove);
    doc.removeEventListener("mouseup", this.#onDragEnd);
  }

  #onHover = (event: MouseEvent) => {
    if (this.#drag || event.buttons !== 0) return;
    if (!event.shiftKey && this.#reporting()) {
      this.#report(event, "move", 3);
      this.#links.hover(null);
      return;
    }
    this.#links.hoverAt(this.#pointAt(event));
  };

  #onEnter = () => {
    this.#pointerInside = true;
    this.#host.requestRender();
  };

  #onLeave = () => {
    this.#pointerInside = false;
    this.#links.hover(null);
    this.#host.requestRender();
  };

  #onDragMove = (event: MouseEvent) => {
    const drag = this.#drag;
    if (!drag) return;
    if (drag.kind === "report") {
      this.#report(event, "move", drag.button);
      return;
    }
    if (drag.kind === "scrollbar") {
      this.#host.setOffset(
        offsetForDrag(drag.geometry, drag.startOffset, event.clientY - drag.startY),
      );
      return;
    }
    drag.moved = true;
    this.#selection.extendTo(this.#pointAt(event));
    this.#host.requestRender();
    const rect = this.#host.canvas.getBoundingClientRect();
    if (event.clientY < rect.top) this.#startAutoScroll(-1);
    else if (event.clientY > rect.bottom) this.#startAutoScroll(1);
    else this.#stopAutoScroll();
  };

  /** 拖选越过边缘：按方向逐行滚动，选区头跟到视口首行或末行。-1 向上（更早的历史）。 */
  #startAutoScroll(direction: -1 | 1) {
    if (this.#autoScroll?.direction === direction) return;
    this.#stopAutoScroll();
    const timer = setInterval(() => {
      const host = this.#host;
      host.setOffset(host.offset() - direction);
      this.#selection.extendTo(
        direction < 0
          ? this.#selection.toAbsolute(0, 0)
          : this.#selection.toAbsolute(host.rows() - 1, host.cols() - 1),
      );
      host.requestRender();
    }, AUTO_SCROLL_INTERVAL_MS);
    this.#autoScroll = { timer, direction };
  }

  #stopAutoScroll() {
    if (!this.#autoScroll) return;
    clearInterval(this.#autoScroll.timer);
    this.#autoScroll = null;
  }

  #onDragEnd = (event: MouseEvent) => {
    const drag = this.#drag;
    if (!drag) return;
    this.#endDrag();
    if (drag.kind === "report") {
      this.#report(event, "release", drag.button);
      return;
    }
    if (drag.kind === "scrollbar") {
      this.#host.requestRender();
      return;
    }
    if (!drag.moved) {
      // 单击：清掉选区，不留单格高亮。
      this.#selection.clear();
      this.#host.requestRender();
      if (drag.hadSelection) this.#host.emitSelection("");
      return;
    }
    const text = this.#selection.text();
    this.#host.emitSelection(text);
    // 沿用整包 Terminal 的行为：选完即复制。剪贴板权限被拒时静默放弃，⌘C / 右键菜单仍可复制。
    if (text) navigator.clipboard?.writeText(text).catch(() => undefined);
  };

  #onContextMenu = (event: MouseEvent) => {
    if (!event.shiftKey && this.#reporting()) {
      // 右键已作为上报交给程序。
      event.preventDefault();
      return;
    }
    // 键盘菜单键等没有先经过 mousedown 的入口，这里补一次准备。
    if (!this.#menu.active) this.#menu.prepare(event, this.#selection.text());
  };

  #onCopy = (event: ClipboardEvent) => {
    const text = this.#selection.text();
    if (!text || !event.clipboardData) return;
    event.clipboardData.setData("text/plain", text);
    event.preventDefault();
  };
}
