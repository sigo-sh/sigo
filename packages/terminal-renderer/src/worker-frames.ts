// 渲染 Worker 的帧节拍：差分帧与交互图层先攒在窗格里，在下一个绘制批次里应用并绘制；同一批次里有新内容的
// 窗格一起画、一起提交，等 GPU 做完后逐个报耗时。
import type { WebRenderer } from "#wasm";

import type { RendererOverlay } from "./contract.ts";
import { sharedDevice } from "./worker-device.ts";
import { fail, panes, post, scope } from "./worker-panes.ts";
import type { Pane } from "./worker-panes.ts";
import { pullScreen, screenChanged } from "./worker-screen.ts";

/**
 * 距上次绘制超过这么久（120Hz 的一帧）时，新内容到达就立刻画（下一个宏任务，先收齐同一批消息），不等 Worker 的
 * 动画帧：Chromium 里 Worker 的动画帧与页面同一个垂直同步，内容在帧中间到达时要多等将近一整帧（P0 基线里
 * paint 一跳的「多等一帧」）。连续输出时两次绘制间隔不足这个数，退回动画帧合并，一帧最多画一次。
 */
const IMMEDIATE_AFTER_MS = 1000 / 120;

const NONE = new Uint32Array(0);

let scheduled = false;
let lastDraw = Number.NEGATIVE_INFINITY;

export function nextFrame(callback: () => void): void {
  if (scope.requestAnimationFrame) scope.requestAnimationFrame(callback);
  else setTimeout(callback, 0);
}

function applyOverlay(target: WebRenderer, overlay: RendererOverlay) {
  const { history, selection, link, scrollbar, preedit } = overlay;
  target.setOverlay(
    history?.rows ?? 0,
    history?.cells ?? NONE,
    history?.text ?? "",
    selection
      ? Uint32Array.of(
          selection.startRow,
          selection.startCol,
          selection.endRow,
          selection.endCol,
          selection.rectangle ? 1 : 0,
        )
      : NONE,
    link ? Uint32Array.of(link.row, link.startCol, link.endCol) : NONE,
    scrollbar
      ? Float32Array.of(
          scrollbar.left,
          scrollbar.trackTop,
          scrollbar.trackHeight,
          scrollbar.thumbTop,
          scrollbar.thumbHeight,
          scrollbar.opacity,
          scrollbar.scrolled ? 1 : 0,
        )
      : new Float32Array(0),
    preedit?.cells ?? NONE,
    preedit?.text ?? "",
  );
  // 亚行滚动与搜索匹配（SIGO-192）：各一个入口，没有时清零 / 清空。
  target.setScroll(overlay.scroll ?? 0);
  target.setMatches(overlay.matches?.spans ?? NONE, overlay.matches?.active ?? -1);
  // 预测回显（SIGO-191）：单独一个入口，没有时清空。
  const prediction = overlay.prediction;
  target.setPrediction(
    prediction?.cells ?? NONE,
    prediction?.text ?? "",
    prediction?.cursor ? Uint32Array.of(prediction.cursor.col, prediction.cursor.row) : NONE,
  );
}

/** 按收到的顺序应用窗格攒下的差分帧与交互图层。 */
export function applyPending(pane: Pane, target: WebRenderer): void {
  const begin = performance.now();
  for (let item = pane.pending.shift(); item; item = pane.pending.shift()) {
    if (!(item instanceof ArrayBuffer)) {
      applyOverlay(target, item);
      continue;
    }
    target.applyFrame(new Uint8Array(item));
    pane.applied += 1;
  }
  pane.applyMs += performance.now() - begin;
}

interface Drawn {
  readonly pane: Pane;
  readonly target: WebRenderer;
  readonly seq: number;
  readonly frames: number;
  readonly applyMs: number;
  readonly renderMs: number;
}

/** 画一个窗格；失败时这个窗格报错，不影响其余窗格。 */
function drawPane(pane: Pane): Drawn | undefined {
  const target = pane.renderer;
  if (!target || pane.failed || pane.released) return undefined;
  try {
    applyPending(pane, target);
    const screen = pane.screen;
    if (screen && screenChanged(screen) && !pullScreen(screen, target)) {
      // 写者正写到一半：这一帧先画旧内容，下一帧重读。
      nextFrame(() => {
        if (panes.get(pane.id) === pane) markDirty(pane);
      });
    }
    const begin = performance.now();
    if (!target.render()) {
      nextFrame(() => {
        if (panes.get(pane.id) === pane && !pane.released) markDirty(pane);
      });
      return undefined;
    }
    const generation = pane.capture;
    if (generation !== undefined) {
      pane.capture = undefined;
      // 在本次 draw 的任务内取得像素。即使后面已有同尺寸的新一代，回执仍只属于此帧。
      void createImageBitmap(pane.canvas)
        .then((bitmap) => {
          if (panes.get(pane.id) !== pane || pane.released) bitmap.close();
          else post({ kind: "captured", pane: pane.id, generation, bitmap }, [bitmap]);
        })
        .catch((error: unknown) => fail(pane, error));
    }
    const drawn = {
      pane,
      target,
      seq: pane.received,
      frames: pane.applied,
      applyMs: pane.applyMs,
      renderMs: performance.now() - begin,
    };
    pane.applied = 0;
    pane.applyMs = 0;
    return drawn;
  } catch (error) {
    fail(pane, error);
    return undefined;
  }
}

/** 回读文字请求：网格就是刚画上的那份（有待画内容时 drawAll 画完再回）。 */
export function answerReads(pane: Pane): void {
  for (const id of pane.reads.splice(0)) {
    post({ kind: "text", pane: pane.id, id, text: pane.renderer?.text() ?? "" });
  }
}

/** 一个绘制批次：画全部有新内容的窗格，等 GPU 做完后逐个报耗时。 */
function drawAll() {
  scheduled = false;
  const begin = performance.now();
  lastDraw = begin;
  const drawn: Drawn[] = [];
  for (const pane of panes.values()) {
    if (!pane.dirty) continue;
    pane.dirty = false;
    const result = drawPane(pane);
    if (result) drawn.push(result);
    answerReads(pane);
  }
  if (!drawn.length) return;
  void settleBatch(drawn, begin);
}

async function settleBatch(drawn: readonly Drawn[], begin: number) {
  const shared = await sharedDevice()?.catch(() => undefined);
  // WebGPU 窗格共用一个设备，等一次就够；WebGL2 窗格各自一个设备（提交即同步，等待立即兑现）。
  if (shared) await shared.gpuIdle();
  else await Promise.all(drawn.map(({ target }) => target.gpuIdle()));
  const gpuMs = performance.now() - begin;
  const deviceError = shared?.takeError();
  for (const item of drawn) {
    const { pane, target } = item;
    if (!panes.has(pane.id)) continue;
    const error = deviceError ?? (shared ? undefined : target.takeError());
    if (error) {
      fail(pane, new Error(`GPU 报错：${error}`));
      continue;
    }
    if (!pane.report) continue;
    post({
      kind: "rendered",
      pane: pane.id,
      seq: item.seq,
      frames: item.frames,
      applyMs: item.applyMs,
      renderMs: item.renderMs,
      gpuMs,
    });
  }
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  if (performance.now() - lastDraw >= IMMEDIATE_AFTER_MS) setTimeout(drawAll, 0);
  else nextFrame(drawAll);
}

/** 窗格有新内容：排进下一个绘制批次。 */
export function markDirty(pane: Pane): void {
  pane.dirty = true;
  schedule();
}
