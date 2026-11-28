import type { CanvasRenderer } from "ghostty-web";

type RenderCursor = (col: number, row: number) => void;

/**
 * 失焦时把光标画成空心块，聚焦时保持渲染器原样（实心块、竖线或下划线），与 Ghostty / Herdr 一致：
 * 多个终端并排时只有聚焦的那个是实心。
 *
 * ghostty-web 0.4.0 的 CanvasRenderer 光标恒为实心、没有失焦样式，`renderCursor` 又是私有方法，
 * 只能在实例上替换。它在每帧行画完后最后调用，所以这里画的框盖在格子内容之上。
 */
export function installFocusAwareCursor(
  renderer: CanvasRenderer,
  canvas: HTMLCanvasElement,
  options: { focused: () => boolean; color: () => string },
): void {
  const target = renderer as unknown as { renderCursor: RenderCursor };
  const original = target.renderCursor.bind(renderer);
  target.renderCursor = (col, row) => {
    if (options.focused()) {
      original(col, row);
      return;
    }
    const context = canvas.getContext("2d");
    if (!context) return;
    const { width, height } = renderer.getMetrics();
    const line = 1;
    context.save();
    context.strokeStyle = options.color();
    context.lineWidth = line;
    // 线宽一半内缩，框完整落在本格内，不压到相邻格。
    context.strokeRect(
      col * width + line / 2,
      row * height + line / 2,
      width - line,
      height - line,
    );
    context.restore();
  };
}
