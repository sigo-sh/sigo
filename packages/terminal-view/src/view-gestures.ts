// 视图根元素上的本地手势（SIGO-152 / SIGO-192）：点按一律落到唯一输入元素；滚轮在程序没接管鼠标且
// 不在全屏程序时滚回看历史（按像素跟手、按行 / 按页缓动），全屏程序里换成方向键送给程序。
import type { PointerController } from "./pointer/controller.ts";
import type { TerminalHistoryScrollBlock } from "./view-api.ts";
import type { ScrollPosition } from "./view-scroll.ts";
import { WheelLines, wheelArrowCount } from "./wheel.ts";

export interface GestureHost {
  readonly pointer: PointerController;
  readonly scroll: ScrollPosition;
  cellHeight(): number;
  rows(): number;
  focusInput(): void;
  historyScrollBlocked(): TerminalHistoryScrollBlock | undefined;
  wheelArrow(code: "ArrowUp" | "ArrowDown"): void;
  /** 宿主提供统一原生滚动区域（SIGO-195）：历史滚轮与滚动条交给宿主，这里只保留程序鼠标上报与全屏方向键。 */
  externalScroll: boolean;
}

export class ViewGestures {
  readonly #root: HTMLElement;
  readonly #host: GestureHost;
  readonly #wheel = new WheelLines();

  constructor(root: HTMLElement, host: GestureHost) {
    this.#root = root;
    this.#host = host;
    root.addEventListener("mousedown", this.#onMouseDown);
    root.addEventListener("wheel", this.#onWheel, { passive: false });
  }

  dispose(): void {
    this.#root.removeEventListener("mousedown", this.#onMouseDown);
    this.#root.removeEventListener("wheel", this.#onWheel);
  }

  #onMouseDown = (event: MouseEvent) => {
    // 点进终端一律落到唯一的输入元素；阻止默认行为，免得焦点落到画布或页面上。
    event.preventDefault();
    this.#host.focusInput();
  };

  #onWheel = (event: WheelEvent) => {
    const { pointer, scroll } = this.#host;
    const external = this.#host.externalScroll;
    if (!external) event.preventDefault();
    // Shift / Ctrl / 横向手势明确交给本地视口（平移、缩放），不变成历史回滚或程序方向键。
    if (
      external &&
      (event.ctrlKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY))
    )
      return;
    const block = this.#host.historyScrollBlocked();
    if (block === "mode-sync") {
      event.preventDefault();
      return;
    }
    const reportsMouse = pointer.reportsWheel(event);
    if (reportsMouse || block === "alternate-screen") {
      event.preventDefault();
      const lines = this.#wheel.lines(event, this.#host.cellHeight(), this.#host.rows());
      if (lines === 0) return;
      if (reportsMouse) {
        pointer.reportWheel(event, lines);
        return;
      }
      const code = lines < 0 ? "ArrowUp" : "ArrowDown";
      const count = wheelArrowCount(lines);
      for (let index = 0; index < count; index++) this.#host.wheelArrow(code);
      return;
    }
    if (external) return;
    // 像素增量直接跟手，按行或按页滚轮用缓动。
    const pixels = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL;
    const rows =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? event.deltaY
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? event.deltaY * this.#host.rows()
          : event.deltaY / (this.#host.cellHeight() || 1);
    scroll.scrollBy(-rows, !pixels);
  };
}
