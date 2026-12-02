// 第一屏完整画面（ADR-0028「挂载策略」，SIGO-293）：挂上后 Companion 先转发 core 的重放画面（尺寸 + 一串输出），
// 之后才是新的 PTY 输出。记录里没有「重放结束」的标记，这里按到达节奏判断：第一次知道尺寸或收到输出后开始，
// 输出停了 `settleMs`（重放是一口气发完的）即算收齐；一直在刷屏时最多等 `capMs`。之后不再判断。
// 未挂载的远程终端切换时等它（全系统唯一的等待），所以要短：停顿取两帧。

export interface FirstScreenPorts {
  /** 定时器（测试里换成假时钟）；返回取消函数。 */
  schedule(ms: number, run: () => void): () => void;
  /** 第一屏收齐（只调一次）。 */
  ready(): void;
}

export const FIRST_SCREEN_SETTLE_MS = 32;
export const FIRST_SCREEN_CAP_MS = 1000;

export class FirstScreen {
  readonly #ports: FirstScreenPorts;
  readonly #settleMs: number;
  readonly #capMs: number;
  #done = false;
  #cancelSettle: (() => void) | undefined;
  #cancelCap: (() => void) | undefined;

  constructor(
    ports: FirstScreenPorts,
    settleMs = FIRST_SCREEN_SETTLE_MS,
    capMs = FIRST_SCREEN_CAP_MS,
  ) {
    this.#ports = ports;
    this.#settleMs = settleMs;
    this.#capMs = capMs;
  }

  get done(): boolean {
    return this.#done;
  }

  /** 知道了 PTY 尺寸或收到一段输出：重放还在来，停顿计时重来。 */
  activity(): void {
    if (this.#done) return;
    this.#cancelCap ??= this.#ports.schedule(this.#capMs, () => this.#finish());
    this.#cancelSettle?.();
    this.#cancelSettle = this.#ports.schedule(this.#settleMs, () => this.#finish());
  }

  /** 挂载结束：不再报告。 */
  dispose(): void {
    this.#done = true;
    this.#clear();
  }

  #finish() {
    if (this.#done) return;
    this.#done = true;
    this.#clear();
    this.#ports.ready();
  }

  #clear() {
    this.#cancelSettle?.();
    this.#cancelCap?.();
    this.#cancelSettle = undefined;
    this.#cancelCap = undefined;
  }
}
