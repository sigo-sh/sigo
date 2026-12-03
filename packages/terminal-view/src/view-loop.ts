// 视图循环与可见性（ADR-0015 / SIGO-192）：把重画排到下一帧，每帧先推进滚动缓动再画；
// 隐藏时停帧，显示时重画。
export interface LoopHooks {
  disposed(): boolean;
  /** 每帧推进滚动缓动。 */
  step(now: number): void;
  /** 每帧把输入框、交互图层与图片推到渲染器。 */
  draw(): void;
  setReaderVisible(visible: boolean): void;
}

export class ViewLoop {
  readonly #hooks: LoopHooks;
  #handle: number | undefined;
  #visible = true;

  constructor(hooks: LoopHooks) {
    this.#hooks = hooks;
  }

  get visible(): boolean {
    return this.#visible;
  }

  /** 排一帧重画；隐藏、已排上或已销毁时什么也不做。 */
  request(): void {
    if (!this.#visible || this.#handle !== undefined || this.#hooks.disposed()) return;
    this.#handle = requestAnimationFrame((now) => {
      this.#handle = undefined;
      this.#hooks.step(now);
      this.#hooks.draw();
    });
  }

  cancel(): void {
    if (this.#handle === undefined) return;
    cancelAnimationFrame(this.#handle);
    this.#handle = undefined;
  }

  setVisible(visible: boolean): void {
    if (visible === this.#visible) return;
    this.#visible = visible;
    this.#hooks.setReaderVisible(visible);
    if (visible) this.request();
    else this.cancel();
  }
}
