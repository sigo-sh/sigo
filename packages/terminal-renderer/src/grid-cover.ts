// 网格交接只保留一层像素。分隔线仍由页面排版，旧画面按原 CSS 字格裁切。
export class GridCover {
  #layer: HTMLCanvasElement | undefined;
  #removal = 0;

  get active(): boolean {
    return !!this.#layer;
  }

  retain(): void {
    cancelAnimationFrame(this.#removal);
  }

  hold(
    container: HTMLElement,
    source: HTMLCanvasElement,
    pixels: { width: number; height: number },
  ): void {
    if (this.#layer) return;
    const layer = document.createElement("canvas");
    layer.width = pixels.width;
    layer.height = pixels.height;
    layer.style.cssText = source.style.cssText;
    Object.assign(layer.style, {
      position: "absolute",
      top: "0",
      left: "0",
      pointerEvents: "none",
    });
    const context = layer.getContext("2d");
    if (!context) throw new Error("无法保留终端画面的像素");
    context.drawImage(source, 0, 0, pixels.width, pixels.height);
    container.style.position = "relative";
    container.append(layer);
    this.#layer = layer;
  }

  present(bitmap: ImageBitmap, canvas: HTMLCanvasElement): void {
    const layer = this.#layer;
    if (!layer) throw new Error("网格交接缺少待替换的画面");
    layer.width = bitmap.width;
    layer.height = bitmap.height;
    layer.style.width = canvas.style.width;
    layer.style.height = canvas.style.height;
    layer.getContext("2d")?.drawImage(bitmap, 0, 0);
    canvas.style.visibility = "";
    // 让已完成的位图跨过合成器接入新画布的第一帧，再恢复直接出画。
    this.#removal = requestAnimationFrame(() => {
      this.#removal = requestAnimationFrame(() => this.release());
    });
  }

  release(): void {
    this.retain();
    this.#layer?.remove();
    this.#layer = undefined;
  }
}
