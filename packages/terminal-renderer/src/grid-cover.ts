// 网格交接只保留一层像素。分隔线仍由页面排版，旧画面按原 CSS 字格裁切。
export class GridCover {
  #layer: HTMLCanvasElement | undefined;
  #host: HTMLDivElement | undefined;
  #removal = 0;
  #behind = false;
  #composited = false;

  get active(): boolean {
    return !!this.#layer;
  }

  get pixels(): number {
    return this.#layer ? this.#layer.width * this.#layer.height : 0;
  }

  retain(): void {
    cancelAnimationFrame(this.#removal);
  }

  hold(
    container: HTMLElement,
    source: HTMLCanvasElement,
    pixels: { width: number; height: number },
  ): void {
    if (this.#layer && this.#host) {
      if (this.#behind) {
        // 直接画布已有后续输出时刷新保护层；尚未接上合成的透明 backing 不会抹掉已呈现的位图。
        this.#layer
          .getContext("2d")
          ?.drawImage(source, 0, 0, this.#layer.width, this.#layer.height);
        this.#host.style.zIndex = "1";
        this.#behind = false;
      }
      return;
    }
    const layer = document.createElement("canvas");
    layer.width = pixels.width;
    layer.height = pixels.height;
    const host = document.createElement("div");
    host.dataset.gridCoverPixels = String(layer.width * layer.height);
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = source.style.cssText;
    Object.assign(host.style, {
      position: "absolute",
      top: "0",
      left: "0",
      pointerEvents: "none",
      zIndex: "1",
    });
    layer.style.cssText = "display:block;width:100%;height:100%";
    host.attachShadow({ mode: "closed" }).append(layer);
    const context = layer.getContext("2d");
    if (!context) throw new Error("无法保留终端画面的像素");
    context.drawImage(source, 0, 0, pixels.width, pixels.height);
    container.style.position = "relative";
    container.append(host);
    this.#host = host;
    this.#layer = layer;
  }

  present(bitmap: ImageBitmap, canvas: HTMLCanvasElement): void {
    const layer = this.#layer;
    const host = this.#host;
    if (!layer || !host) throw new Error("网格交接缺少待替换的画面");
    layer.width = bitmap.width;
    layer.height = bitmap.height;
    host.dataset.gridCoverPixels = String(layer.width * layer.height);
    host.style.width = canvas.style.width;
    host.style.height = canvas.style.height;
    layer.getContext("2d")?.drawImage(bitmap, 0, 0);
    canvas.style.visibility = "";
    canvas.style.position = "relative";
    canvas.style.zIndex = "0";
    // WebKit 首次合成新 GPU 画布可以晚于 Worker 和页面动画帧。把已提交位图留在画布后面，
    // 透明区域自然透出同一帧；后续 GPU 帧直接显示，下一次交接复用同一层，隐藏时统一释放。
    host.style.zIndex = "-1";
    if (host.parentElement) host.parentElement.style.isolation = "isolate";
    this.#behind = true;
    // 读取 backing 可以早于 Electron 合成器接收它。即使后续输出立刻到达也要给合成器留出交付时间。
    this.#composited = false;
    let presentedFrames = 0;
    let remaining = 12;
    const check = () => {
      this.#composited = ++presentedFrames >= 5;
      this.releaseIfOpaque(canvas);
      if (this.#behind && --remaining > 0) this.#removal = requestAnimationFrame(check);
    };
    this.#removal = requestAnimationFrame(check);
  }

  /** GPU 清屏总会把整张颜色附件置为不透明。只核实 backing 是否已交付，不依据终端颜色或文字判空。 */
  releaseIfOpaque(canvas: HTMLCanvasElement): void {
    if (!this.#behind || !this.#composited) return;
    const sample = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
    if (!sample) return;
    sample.drawImage(canvas, 0, 0, 1, 1, 0, 0, 1, 1);
    if (sample.getImageData(0, 0, 1, 1).data[3] === 255) this.release();
  }

  release(): void {
    this.retain();
    this.#host?.remove();
    this.#host = undefined;
    this.#layer = undefined;
    this.#behind = false;
  }
}
