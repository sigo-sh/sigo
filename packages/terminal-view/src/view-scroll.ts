// 视图的回看滚动位置（SIGO-181 / SIGO-192）：整行偏移、亚行小数与按行 / 按页滚轮的缓动。
// 位置一律按「离底部多少行」计；变动经回调交回视图（指针层、读屏层、重画与 scroll 事件）。

/** 缓动的时间常数（毫秒）：每帧走完剩余距离的 1 - e^(-dt/τ)。 */
const SMOOTH_TAU_MS = 50;
/** 停在两行之间的最小有效偏移（行）：更小的当作整行，免得多推一行历史。 */
const FRACTION_EPSILON = 0.001;

export interface ScrollHooks {
  /** 镜像当前的历史行数（视图已销毁时为 0）。 */
  scrollbackLength(): number;
  /** 整行偏移变了。 */
  offsetChanged(): void;
  /** 只有亚行小数变了（整行未动）。 */
  fractionChanged(): void;
  /** 要再画一帧（亚行小数变了、或缓动没走完）。 */
  requestRender(): void;
}

export class ScrollPosition {
  readonly #hooks: ScrollHooks;
  #offset = 0;
  /** 亚行滚动（SIGO-192）：在 `#offset` 之上再往上滚的行数（0 ≤ fraction < 1）。 */
  #fraction = 0;
  /** 缓动目标（行，`offset + fraction` 口径）；没有动画时为 null。 */
  #target: number | null = null;
  #clock = 0;
  /** 上次跟进时镜像的历史行数（回看时按增量下移视口）。 */
  #knownScrollback = 0;

  constructor(hooks: ScrollHooks) {
    this.#hooks = hooks;
  }

  get offset(): number {
    return this.#offset;
  }

  get fraction(): number {
    return this.#fraction;
  }

  /** 是否停在回看历史里（不在底部）。 */
  get scrolledBack(): boolean {
    return this.#offset > 0 || this.#fraction > 0;
  }

  /** 停掉缓动。 */
  stop(): void {
    this.#target = null;
  }

  /** 镜像的历史增长了（SIGO-181）：回看中按新增的历史行数下移视口，保持看着同一段内容。 */
  followScrollback(after: number): void {
    const grown = Math.max(0, after - this.#knownScrollback);
    if (this.scrolledBack) {
      this.setOffset(this.#offset + grown, true);
      if (this.#target !== null) this.#target += grown;
    }
    this.#knownScrollback = after;
  }

  /** 整行滚动位置；`keepFraction` 时保留亚行偏移（历史增长下移视口），否则落到整行上。 */
  setOffset(offset: number, keepFraction = false): void {
    const scrollback = this.#hooks.scrollbackLength();
    const next = Math.max(0, Math.min(scrollback, offset));
    const fraction = keepFraction && next < scrollback ? this.#fraction : 0;
    if (fraction !== this.#fraction) {
      this.#fraction = fraction;
      this.#hooks.requestRender();
    }
    if (next === this.#offset) return;
    this.#offset = next;
    this.#hooks.offsetChanged();
  }

  /** 平滑滚动的位置（行，离底部；带亚行小数，SIGO-192）。 */
  #position(): number {
    return this.#offset + this.#fraction;
  }

  #setPosition(position: number) {
    const scrollback = this.#hooks.scrollbackLength();
    const clamped = Math.max(0, Math.min(scrollback, position));
    let offset = Math.floor(clamped);
    let fraction = clamped - offset;
    if (fraction < FRACTION_EPSILON) fraction = 0;
    else if (fraction > 1 - FRACTION_EPSILON) {
      offset += 1;
      fraction = 0;
    }
    if (offset >= scrollback) fraction = 0;
    this.setOffset(offset);
    if (fraction !== this.#fraction) {
      this.#fraction = fraction;
      this.#hooks.fractionChanged();
    }
  }

  /** 滚一段距离（行，正数往历史里滚）：按像素的增量直接跟手，按行 / 按页的缓动过去。 */
  scrollBy(rows: number, animate: boolean): void {
    if (!animate) {
      this.#target = null;
      this.#setPosition(this.#position() + rows);
      return;
    }
    const scrollback = this.#hooks.scrollbackLength();
    const base = this.#target ?? this.#position();
    this.#target = Math.max(0, Math.min(scrollback, base + rows));
    this.#clock = performance.now();
    this.#hooks.requestRender();
  }

  /** 每帧推进缓动；到了就停。 */
  step(now: number): void {
    const target = this.#target;
    if (target === null) return;
    const dt = Math.max(0, now - this.#clock);
    this.#clock = now;
    const position = this.#position();
    const remaining = target - position;
    const next =
      Math.abs(remaining) < 0.01
        ? target
        : position + remaining * (1 - Math.exp(-dt / SMOOTH_TAU_MS));
    this.#setPosition(next);
    if (next === target) this.#target = null;
    else this.#hooks.requestRender();
  }
}
