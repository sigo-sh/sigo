// 程序收到 SIGWINCH 会不会重画（SIGO-296）：在数据通道 worker 里按 core 的记录学——PTY 尺寸变了之后（挂上后的
// 第一份尺寸不算）程序在 WINCH_RESPONSE_MS 内出了字就算会重画，没出字就算不重画；core 改尺寸后紧跟的整屏重同步
// 不算程序的字。点击兜底（redraw-wait.ts）只对会重画的程序有用：静态输出（日志、跑完的命令）等不来重画，等满上限
// 白白拖慢切换。主线程据此跳过等待。每次尺寸变化都重新学（程序会换），结论变了才报。纯逻辑，定时器经参数交入。
import type { TerminalGrid } from "@sigo/terminals/contract";

import { isCoreSnapshot } from "./redraw-wait.ts";

/** 尺寸变了以后等程序出字的时长：与点击兜底的上限（REDRAW_WAIT_MS）一致，到时还没出字的程序等了也没用。 */
export const WINCH_RESPONSE_MS = 150;

type Schedule = (ms: number, run: () => void) => () => void;

export class WinchResponse {
  readonly #schedule: Schedule;
  readonly #report: (redraws: boolean) => void;
  #size: TerminalGrid | undefined;
  /** 正在看这次尺寸变化之后程序出不出字。 */
  #watching: (() => void) | undefined;
  /** 刚变尺寸、core 的整屏重同步还没来。 */
  #snapshotDue = false;
  #known: boolean | undefined;

  constructor(schedule: Schedule, report: (redraws: boolean) => void) {
    this.#schedule = schedule;
    this.#report = report;
  }

  /** core 回报的 PTY 尺寸。 */
  size(grid: TerminalGrid): void {
    const previous = this.#size;
    this.#size = grid;
    if (!previous || (previous.cols === grid.cols && previous.rows === grid.rows)) return;
    this.#watching?.();
    this.#snapshotDue = true;
    this.#watching = this.#schedule(WINCH_RESPONSE_MS, () => this.#settle(false));
  }

  /** core 转来一段终端输出。 */
  output(data: Uint8Array): void {
    if (!this.#watching) return;
    const snapshot = this.#snapshotDue && isCoreSnapshot(data);
    this.#snapshotDue = false;
    if (!snapshot) this.#settle(true);
  }

  dispose(): void {
    this.#watching?.();
    this.#watching = undefined;
  }

  #settle(redraws: boolean) {
    this.dispose();
    if (this.#known === redraws) return;
    this.#known = redraws;
    this.#report(redraws);
  }
}
