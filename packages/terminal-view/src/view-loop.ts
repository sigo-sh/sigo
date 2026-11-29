// 视图循环与可见性（ADR-0015 / SIGO-187 / SIGO-192）：把重画排到下一帧，每帧先推进滚动缓动再画；
// 隐藏时停帧、退出输入，按保留策略决定是否请渲染器释放画布，显示时用最新外观建回画布并重画。
export interface LoopHooks {
  disposed(): boolean;
  /** 每帧推进滚动缓动。 */
  step(now: number): void;
  /** 每帧把输入框、交互图层与图片推到渲染器。 */
  draw(): void;
  /** 显示时重推外观（画布被释放过时渲染器据此建回来）。 */
  configure(): void;
  setReaderVisible(visible: boolean): void;
  /** 隐藏时退出输入：撤掉组合中的预编辑串并失焦。 */
  exitInput(): void;
  releaseCanvas(): void;
  canvasReleased(): boolean;
}

export class ViewLoop {
  readonly #hooks: LoopHooks;
  #handle: number | undefined;
  #visible = true;
  /** 隐藏时是否保留画布像素；不保留时隐藏即请渲染器释放，显示时整屏重画。 */
  #retainCanvas = true;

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
    if (visible) {
      // 隐藏时释放了画布：再推一次外观，渲染器按尺寸建回画布并整屏重画。
      if (this.#hooks.canvasReleased()) this.#hooks.configure();
      this.request();
      return;
    }
    this.cancel();
    this.#hooks.exitInput();
    if (!this.#retainCanvas) this.#hooks.releaseCanvas();
  }

  setRetainCanvas(retain: boolean): void {
    if (retain === this.#retainCanvas) return;
    this.#retainCanvas = retain;
    if (!retain && !this.#visible) this.#hooks.releaseCanvas();
  }
}
