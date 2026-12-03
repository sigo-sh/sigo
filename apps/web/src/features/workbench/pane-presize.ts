// 预定本机终端尺寸（SIGO-299，ADR-0016 2026-12-03 修订），对齐 herdr-app 的 `fit_hidden_tabs`：
// - 布局引擎每次重排把各窗格的行列交给 PresizePlanner；行列连续约 1 s 不变（窗口几何稳定）才按布局预定后台
//   终端的 PTY 尺寸，让程序在看不见的地方重画，首次点开就是完整的新画面。尺寸没变的不重发——别的客户端
//   （herdr-app）后来收回了尺寸也不追，等用户点开时再收回，两边不来回抢。
// - 先当前标签、再当前 Space、再其余，分批并发（Companion 按挂载分队列，SIGO-298）。
// - awaitTabRedraw 是点击兜底：尺寸仍不一致的终端保留旧画面，等程序按新尺寸重画完（local-vt/redraw-wait.ts）
//   再一次切过去，上限 150 ms。
// React-free；定时器经 ports 交入，单测用假时钟。
import type { TerminalGrid } from "@sigo/terminals/contract";

/** 窗口几何稳定多久才预定。 */
export const PRESIZE_SETTLE_MS = 1000;
/** 每批并发预定的终端数。 */
export const PRESIZE_BATCH = 8;
/** 点击兜底的等待上限：到时照常切过去（本地 reflow）。 */
export const REDRAW_WAIT_MS = 150;

type Schedule = (ms: number, run: () => void) => () => void;
/** 预定一个终端的尺寸；返回 Promise 时等它回执再发下一批。 */
export type PresizeRun = (grid: TerminalGrid) => Promise<void> | undefined;

export interface PresizePlannerPorts<K> {
  readonly schedule: Schedule;
  /** 先后：0 当前标签，1 当前 Space，2 其余。 */
  rank(key: K): number;
  readonly batch?: number;
  readonly settleMs?: number;
}

const same = (a: TerminalGrid | undefined, b: TerminalGrid) =>
  !!a && a.cols === b.cols && a.rows === b.rows;

/** 按窗格键 `K` 预定尺寸（舞台用窗格登记对象本身作键）。 */
export class PresizePlanner<K> {
  readonly #ports: PresizePlannerPorts<K>;
  /** 行列变了、还没预定的窗格。 */
  readonly #pending = new Map<K, { grid: TerminalGrid; run: PresizeRun }>();
  /** 每个窗格上次按哪个尺寸预定过。 */
  readonly #dispatched = new Map<K, TerminalGrid>();
  #cancel: (() => void) | undefined;
  /** 每次几何变化加一：进行中的一轮看到它变了就停下，等新一轮。 */
  #generation = 0;
  /** 工作台露在前面：藏起来的那层（单终端页下面常挂的工作台）布局不是这台设备看到的，不预定。 */
  #active = true;

  constructor(ports: PresizePlannerPorts<K>) {
    this.#ports = ports;
  }

  /** 布局引擎给出某个窗格的行列（每次重排都给）。 */
  note(key: K, grid: TerminalGrid, run: PresizeRun): void {
    if (!this.#active) return;
    if (same(this.#dispatched.get(key), grid)) {
      this.#pending.delete(key);
      return;
    }
    const pending = this.#pending.get(key);
    if (same(pending?.grid, grid)) {
      if (pending) pending.run = run;
      return;
    }
    this.#pending.set(key, { grid, run });
    this.#generation += 1;
    this.#cancel?.();
    this.#cancel = this.#ports.schedule(this.#ports.settleMs ?? PRESIZE_SETTLE_MS, () => {
      this.#cancel = undefined;
      void this.#flush();
    });
  }

  /** 窗格撤掉：不再预定，记下的尺寸也丢掉。 */
  forget(key: K): void {
    this.#pending.delete(key);
    this.#dispatched.delete(key);
  }

  /** 工作台藏起或露出。藏起时撤掉还没发的预定；露出后由下一次重排重新给行列。 */
  setActive(active: boolean): void {
    if (this.#active === active) return;
    this.#active = active;
    if (!active) this.dispose();
  }

  dispose(): void {
    this.#cancel?.();
    this.#cancel = undefined;
    this.#pending.clear();
    this.#generation += 1;
  }

  async #flush() {
    const generation = this.#generation;
    const order = [...this.#pending.keys()].sort(
      (a, b) => this.#ports.rank(a) - this.#ports.rank(b),
    );
    const size = this.#ports.batch ?? PRESIZE_BATCH;
    for (let start = 0; start < order.length; start += size) {
      const runs: Promise<void>[] = [];
      for (const key of order.slice(start, start + size)) {
        const entry = this.#pending.get(key);
        if (!entry) continue;
        this.#pending.delete(key);
        this.#dispatched.set(key, entry.grid);
        const result = entry.run(entry.grid);
        if (result) runs.push(result);
      }
      if (runs.length) await Promise.allSettled(runs);
      if (generation !== this.#generation) return;
    }
  }
}

let redrawing: AbortController | undefined;

/**
 * 切到一个标签前要不要等（点击兜底，SIGO-299）：`prepare` 返回 undefined（尺寸都已一致）时返回 false，当帧切换；
 * 否则保留旧画面，等程序重画完或到 150 ms 上限再调 `present`（这时同步切过去），返回 true。再次点击取消上一次。
 */
export function awaitTabRedraw(
  prepare: (signal: AbortSignal) => Promise<void> | undefined,
  present: () => void,
): boolean {
  redrawing?.abort();
  redrawing = undefined;
  const controller = new AbortController();
  const wait = prepare(controller.signal);
  if (!wait) return false;
  redrawing = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, REDRAW_WAIT_MS);
  });
  void Promise.race([wait, expired]).then(() => {
    clearTimeout(timer);
    if (redrawing !== controller || controller.signal.aborted) return;
    redrawing = undefined;
    present();
    // 切过去之后撤掉还在等的（到上限时程序还没画完）。
    controller.abort();
  });
  return true;
}
