// 点击兜底的「程序按新尺寸重画完」（SIGO-299）：在数据通道 worker 里按 core 的记录判断——PTY 尺寸记录到了
// 目标尺寸之后又来了程序的输出（收到 SIGWINCH 开始重画），且输出停顿 32 ms，即算画好。core 改完尺寸紧跟着发的
// 整屏重同步（`CAN ESC [ ! p` 开头，实测在尺寸记录后 1 ms 内）是 core 按旧内容 reflow 的画面，不算；本地
// reflow 不经 core，也不算。PTY 又被改走时重新等。等待上限由主线程给（REDRAW_WAIT_MS）。纯逻辑，定时器经参数交入。
import type { TerminalGrid } from "@sigo/terminals/contract";

/** 重画输出停下这么久算画好。 */
export const REDRAW_QUIET_MS = 32;

type Schedule = (ms: number, run: () => void) => () => void;

/** core 的整屏重同步以 CAN（中止进行中的序列）+ DECSTR 开头。 */
const SNAPSHOT_PREFIX = [0x18, 0x1b, 0x5b, 0x21, 0x70];

/** 这段输出是 core 改尺寸后紧跟着发的整屏重同步（不是程序的字）。 */
export function isCoreSnapshot(data: Uint8Array): boolean {
  return SNAPSHOT_PREFIX.every((byte, index) => data[index] === byte);
}

const same = (a: TerminalGrid, b: TerminalGrid) => a.cols === b.cols && a.rows === b.rows;

export class RedrawWait {
  readonly done: Promise<void>;
  readonly target: TerminalGrid;
  readonly #schedule: Schedule;
  #resolve!: () => void;
  #atTarget = false;
  /** 刚到目标尺寸、core 的整屏重同步还没来。 */
  #snapshotDue = false;
  #quiet: (() => void) | undefined;

  constructor(target: TerminalGrid, schedule: Schedule) {
    this.target = target;
    this.#schedule = schedule;
    this.done = new Promise((resolve) => (this.#resolve = resolve));
  }

  /** core 回报的 PTY 尺寸。 */
  size(grid: TerminalGrid): void {
    const reached = same(grid, this.target);
    if (reached && !this.#atTarget) this.#snapshotDue = true;
    this.#atTarget = reached;
    if (reached) return;
    this.#quiet?.();
    this.#quiet = undefined;
  }

  /** core 转来一段终端输出。 */
  output(data: Uint8Array): void {
    if (!this.#atTarget) return;
    const snapshot = this.#snapshotDue && isCoreSnapshot(data);
    this.#snapshotDue = false;
    if (snapshot) return;
    this.#quiet?.();
    this.#quiet = this.#schedule(REDRAW_QUIET_MS, () => this.#resolve());
  }

  /** 不用再等（挂载结束、换了目标）。 */
  cancel(): void {
    this.#quiet?.();
    this.#resolve();
  }
}
