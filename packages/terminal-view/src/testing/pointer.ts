// 指针测试夹具：按格子坐标派发鼠标事件。坐标取格子中心，换算只依赖公开的 cellSize 与画面容器的位置。
import type { Mounted } from "./fixture.ts";

export interface MouseOptions {
  button?: number;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  detail?: number;
  /** 按住的键位掩码；默认只在 mousedown 时带上本次按下的键。 */
  buttons?: number;
}

/** 上屏的画面元素（交给渲染器的容器）：指针事件挂在它上面，坐标按它换算。 */
export function canvasOf(mounted: Mounted): HTMLElement {
  const screen = mounted.renderer.container;
  if (!screen) throw new Error("View did not attach container to renderer");
  return screen;
}

export function textareaOf(mounted: Mounted): HTMLTextAreaElement {
  const textarea = mounted.host.querySelector("textarea");
  if (!textarea) throw new Error("View has no input textarea");
  return textarea;
}

export interface ClientPoint {
  readonly x: number;
  readonly y: number;
}

/** 格子中心的视口坐标。 */
export function cellPoint(mounted: Mounted, col: number, row: number): ClientPoint {
  const rect = canvasOf(mounted).getBoundingClientRect();
  const { width, height } = mounted.view.cellSize;
  return { x: rect.left + (col + 0.5) * width, y: rect.top + (row + 0.5) * height };
}

function buttonMask(button: number): number {
  return button === 1 ? 4 : button === 2 ? 2 : 1;
}

export function mouseAt(
  target: EventTarget,
  type: string,
  point: ClientPoint,
  options: MouseOptions = {},
): MouseEvent {
  const button = options.button ?? 0;
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: point.x,
    clientY: point.y,
    button,
    buttons: options.buttons ?? (type === "mousedown" ? buttonMask(button) : 0),
    detail: options.detail ?? 1,
    shiftKey: options.shiftKey ?? false,
    ctrlKey: options.ctrlKey ?? false,
    metaKey: options.metaKey ?? false,
    altKey: options.altKey ?? false,
  });
  target.dispatchEvent(event);
  return event;
}

/** 从一格拖到另一格（按下、途经终点、松开）。 */
export function drag(
  mounted: Mounted,
  from: [number, number],
  to: [number, number],
  options: MouseOptions = {},
): void {
  const canvas = canvasOf(mounted);
  const start = cellPoint(mounted, ...from);
  const end = cellPoint(mounted, ...to);
  mouseAt(canvas, "mousedown", start, options);
  mouseAt(canvas, "mousemove", end, { buttons: buttonMask(options.button ?? 0), ...options });
  mouseAt(canvas, "mouseup", end, options);
}

export function click(
  mounted: Mounted,
  col: number,
  row: number,
  options: MouseOptions = {},
): void {
  const canvas = canvasOf(mounted);
  const point = cellPoint(mounted, col, row);
  mouseAt(canvas, "mousedown", point, options);
  mouseAt(canvas, "mouseup", point, options);
  mouseAt(canvas, "click", point, options);
}

/** 在输入框上派发 copy，返回写进剪贴板数据的文本。 */
export function copyFrom(element: HTMLElement): string {
  const clipboardData = new DataTransfer();
  element.dispatchEvent(
    new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData }),
  );
  return clipboardData.getData("text/plain");
}
