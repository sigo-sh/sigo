// 指针测试夹具：按格子坐标派发鼠标事件。坐标取格子中心，换算只依赖公开的 cellSize 与 canvas 的位置。
import type { Mounted } from "./fixture.ts";

export interface MouseOptions {
  button?: number;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  detail?: number;
}

export function canvasOf(mounted: Mounted): HTMLCanvasElement {
  const canvas = mounted.host.querySelector("canvas");
  if (!canvas) throw new Error("视图里没有 canvas");
  return canvas;
}

export function textareaOf(mounted: Mounted): HTMLTextAreaElement {
  const textarea = mounted.host.querySelector("textarea");
  if (!textarea) throw new Error("视图里没有输入框");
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
    buttons: type === "mouseup" ? 0 : 1 << [0, 2, 1][button]!,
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
  mouseAt(canvas, "mousemove", end, options);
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
