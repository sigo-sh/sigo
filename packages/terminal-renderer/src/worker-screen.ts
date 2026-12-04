import { HEADER, ScreenReader } from "@sigo/terminal-vt/screen";

// 屏幕 SAB 输入（ADR-0028，SIGO-285）：窗格直接读解析 worker 写的共享屏幕。
// 写者每发布一帧就在帧号上 `Atomics.notify`；这里用 `Atomics.waitAsync` 等帧号变化后把窗格排进下一个绘制批次，
// 没有 waitAsync 的浏览器退回每个动画帧看一次帧号。绘制时只把帧号变了的行交给 wasm（`setScreen` + `applyRow`）。
import type { WebRenderer } from "#wasm";

/** 一个窗格挂着的屏幕：读者、等待用的 Int32 视图、是否被写者打断要重读。 */
export interface PaneScreen {
  readonly reader: ScreenReader;
  readonly words: Int32Array;
  /** 已交给 wasm 的帧号。 */
  applied: number;
  /** 已换掉或窗格已关：等待循环停下。 */
  stopped: boolean;
  /** 标脏后暂停 waitAsync，拉屏完成后调用此回调恢复监听下一帧。 */
  resume: (() => void) | undefined;
}

/** info 槽位（与 @sigo/terminal-vt 的 layout.ts INFO 一致）。 */
const INFO = { cursorX: 4, cursorY: 5, cursorFlags: 6, cursorStyle: 7, modes: 8 } as const;
const EMPTY_U32 = new Uint32Array(0);
const EXTRA_USED_MASK = 0x3fff_ffff;

/** 批量跨界上传脏行的复用缓冲（按需扩容，避免每帧分配 TypedArray）。 */
let batchRows = new Uint16Array(0);
let batchCells = new Uint32Array(0);
let batchExtras = new Uint32Array(0);
let batchExtraSpans = new Uint32Array(0);

function growU16(current: Uint16Array<ArrayBuffer>, needed: number): Uint16Array<ArrayBuffer> {
  if (current.length >= needed) return current;
  return new Uint16Array(Math.max(needed, current.length * 2, 64));
}

function growU32(current: Uint32Array<ArrayBuffer>, needed: number): Uint32Array<ArrayBuffer> {
  if (current.length >= needed) return current;
  const next = new Uint32Array(Math.max(needed, current.length * 2, 256));
  next.set(current);
  return next;
}

/** 提取一行附加区的有效切片：无附加记录时返回空视图，跳过 1 KiB 无效拷贝。 */
function activeExtras(words: Uint32Array): Uint32Array {
  const used = (words[0] ?? 0) & EXTRA_USED_MASK;
  if (used === 0) return EMPTY_U32;
  return words.subarray(0, Math.min(1 + used, words.length));
}

export function openScreen(buffer: SharedArrayBuffer): PaneScreen {
  return {
    reader: new ScreenReader(buffer),
    words: new Int32Array(buffer),
    applied: -1,
    stopped: false,
    resume: undefined,
  };
}

/** 帧号变了没有（绘制前问一次，没变就不读）。 */
export function screenChanged(screen: PaneScreen): boolean {
  return Atomics.load(screen.words, HEADER.frame) !== screen.applied;
}

/**
 * 把帧号变了的行交给渲染器。写者正写到一半时返回 false（调用方下一帧再来），读完返回 true。
 * 行数据是另一个线程写的共享内存：wasm 侧逐行核对长度与行号，坏行抛错由调用方按窗格错误处理。
 */
export function pullScreen(screen: PaneScreen, target: WebRenderer): boolean {
  const snapshot = screen.reader.read();
  if (!snapshot) return false;
  const { info, changedRows } = snapshot;
  const cols = Math.max(1, snapshot.cols);
  const rows = Math.max(1, snapshot.rows);
  target.setScreen(
    cols,
    rows,
    info[INFO.cursorX] ?? 0,
    info[INFO.cursorY] ?? 0,
    info[INFO.cursorFlags] ?? 0,
    info[INFO.cursorStyle] ?? 1,
    info[INFO.modes] ?? 0,
  );
  // 尺寸变了时 wasm 清空网格：读者在尺寸变化时也会交回全部行。
  const count = changedRows.length;
  if (count === 1) {
    const y = changedRows[0];
    if (y !== undefined) {
      target.applyRow(y, screen.reader.rowCells(y), activeExtras(screen.reader.rowExtraWords(y)));
    }
  } else if (count > 1) {
    const rowWords = cols * 4;
    batchRows = growU16(batchRows, count);
    if (batchCells.length < count * rowWords) {
      batchCells = new Uint32Array(Math.max(count * rowWords, batchCells.length * 2));
    }
    if (batchExtraSpans.length < count * 2) {
      batchExtraSpans = new Uint32Array(Math.max(count * 2, batchExtraSpans.length * 2, 128));
    }
    let extraOffset = 0;
    for (let index = 0; index < count; index += 1) {
      const y = changedRows[index];
      if (y === undefined) continue;
      batchRows[index] = y;
      batchCells.set(screen.reader.rowCells(y), index * rowWords);
      const extra = activeExtras(screen.reader.rowExtraWords(y));
      batchExtraSpans[index * 2] = extraOffset;
      batchExtraSpans[index * 2 + 1] = extra.length;
      if (extra.length > 0) {
        batchExtras = growU32(batchExtras, extraOffset + extra.length);
        batchExtras.set(extra, extraOffset);
        extraOffset += extra.length;
      }
    }
    target.applyRows(
      batchRows.subarray(0, count),
      batchCells.subarray(0, count * rowWords),
      extraOffset > 0 ? batchExtras.subarray(0, extraOffset) : EMPTY_U32,
      extraOffset > 0 ? batchExtraSpans.subarray(0, count * 2) : EMPTY_U32,
    );
  }
  screen.applied = snapshot.frame;
  return true;
}

const WAIT_TIMEOUT_MS = 5000;

type WaitAsync = (
  view: Int32Array,
  index: number,
  value: number,
  timeout: number,
) => { async: boolean; value: Promise<string> | string };

/**
 * 监听屏幕 SAB 帧号变化：发现新帧时调用一次 `wake` 后暂停监听，直到渲染端拉屏后调用 `screen.resume?.()` 再续挂
 * `Atomics.waitAsync`。这样刷屏期不会在已标脏等待动画帧的窗口内每秒被唤醒数千次，空载单键仍零延迟唤醒。
 */
export function watchScreen(
  screen: PaneScreen,
  wake: () => void,
  nextFrame: (run: () => void) => void,
): void {
  const waitAsync = (Atomics as unknown as { waitAsync?: WaitAsync }).waitAsync;
  let waiting = false;
  const arm = () => {
    if (screen.stopped || waiting) return;
    const seen = Atomics.load(screen.words, HEADER.frame);
    if (seen !== screen.applied) {
      wake();
      return;
    }
    if (!waitAsync) {
      waiting = true;
      nextFrame(() => {
        waiting = false;
        arm();
      });
      return;
    }
    // 带超时：SAB 被换掉时旧的等待不会永远挂着。
    const result = waitAsync(screen.words, HEADER.frame, seen, WAIT_TIMEOUT_MS);
    waiting = true;
    if (result.async && typeof result.value !== "string") {
      void result.value.then(() => {
        waiting = false;
        arm();
      });
    } else {
      queueMicrotask(() => {
        waiting = false;
        arm();
      });
    }
  };
  screen.resume = arm;
  arm();
}
