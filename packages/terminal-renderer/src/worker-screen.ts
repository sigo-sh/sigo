import { HEADER, ScreenReader } from "@sigo/terminal-vt/screen";

// 屏幕 SAB 输入（ADR-0028，SIGO-285）：窗格直接读解析 worker 写的共享屏幕，不再收差分帧。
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
}

/** info 槽位（与 @sigo/terminal-vt 的 layout.ts INFO 一致）。 */
const INFO = { cursorX: 4, cursorY: 5, cursorFlags: 6, cursorStyle: 7, modes: 8 } as const;

export function openScreen(buffer: SharedArrayBuffer): PaneScreen {
  return {
    reader: new ScreenReader(buffer),
    words: new Int32Array(buffer),
    applied: -1,
    stopped: false,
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
  const { info } = snapshot;
  target.setScreen(
    Math.max(1, snapshot.cols),
    Math.max(1, snapshot.rows),
    info[INFO.cursorX] ?? 0,
    info[INFO.cursorY] ?? 0,
    info[INFO.cursorFlags] ?? 0,
    info[INFO.cursorStyle] ?? 1,
    info[INFO.modes] ?? 0,
  );
  // 尺寸变了时 wasm 清空网格：读者在尺寸变化时也会交回全部行。
  for (const y of snapshot.changedRows)
    target.applyRow(y, screen.reader.rowCells(y), screen.reader.rowExtraWords(y));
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

/** 帧号每变一次调一次 `wake`（同一帧号只叫一次，不空转）；`screen.stopped` 后停。 */
export function watchScreen(
  screen: PaneScreen,
  wake: () => void,
  nextFrame: (run: () => void) => void,
): void {
  const waitAsync = (Atomics as unknown as { waitAsync?: WaitAsync }).waitAsync;
  let woken = screen.applied;
  const loop = () => {
    if (screen.stopped) return;
    const seen = Atomics.load(screen.words, HEADER.frame);
    if (seen !== woken && seen !== screen.applied) {
      woken = seen;
      wake();
    }
    if (!waitAsync) {
      nextFrame(loop);
      return;
    }
    // 带超时：SAB 被换掉时旧的等待不会永远挂着。
    const result = waitAsync(screen.words, HEADER.frame, seen, WAIT_TIMEOUT_MS);
    if (result.async && typeof result.value !== "string") void result.value.then(loop);
    else queueMicrotask(loop);
  };
  loop();
}
