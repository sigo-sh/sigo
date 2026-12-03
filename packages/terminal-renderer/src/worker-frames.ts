// 渲染模块的帧节拍：交互图层先攒在窗格里，屏幕 SAB 的新帧只记一个脏标记，都在下一个绘制批次里读进来并绘制；
// 同一批次里有新内容的窗格一起画、一起提交，等 GPU 做完后逐个报耗时。
import type { WebRenderer } from "#wasm";

import type { RendererOverlay } from "./contract.ts";
import { sharedDevice } from "./worker-device.ts";
import { fail, messageOf, panes, post, surfaces } from "./worker-panes.ts";
import type { Pane, Surface } from "./worker-panes.ts";
import { pullScreen, screenChanged } from "./worker-screen.ts";

/**
 * 距上次绘制超过这么久（120Hz 的一帧）时，新内容到达就立刻画（下一个宏任务，先收齐同一批消息），不等动画帧：
 * 内容在帧中间到达时要多等将近一整帧（P0 基线里 paint 一跳的「多等一帧」）。连续输出时两次绘制间隔不足这个数，退回动画帧合并，一帧最多画一次。
 */
const IMMEDIATE_AFTER_MS = 1000 / 120;

const NONE = new Uint32Array(0);

let scheduled = false;
let lastDraw = Number.NEGATIVE_INFINITY;

export function nextFrame(callback: () => void): void {
  requestAnimationFrame(callback);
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

interface Drawn {
  readonly pane: Pane;
  readonly seq: number;
  readonly screen: number;
  readonly frames: number;
  readonly applyMs: number;
  readonly renderMs: number;
}

/** 读屏幕 SAB 里变了的行，再按收到的顺序应用攒下的图层（图层要配合同一时刻的网格尺寸）。 */
function pullContent(pane: Pane, target: WebRenderer) {
  const screen = pane.screen;
  if (screen && screenChanged(screen)) {
    const begin = performance.now();
    if (pullScreen(screen, target)) {
      pane.applied += 1;
      pane.applyMs += performance.now() - begin;
    } else {
      // 写者正写到一半：这一帧先画旧内容，下一帧重读。
      nextFrame(() => {
        if (panes.get(pane.id) === pane) markDirty(pane);
      });
    }
  }
  for (let item = pane.pending.shift(); item; item = pane.pending.shift())
    applyOverlay(target, item);
}

/** 这一帧画完了：记下回执要的数，清零累计。 */
function drawnItem(pane: Pane, renderMs: number): Drawn {
  const drawn = {
    pane,
    seq: pane.received,
    screen: pane.screen?.applied ?? -1,
    frames: pane.applied,
    applyMs: pane.applyMs,
    renderMs,
  };
  pane.applied = 0;
  pane.applyMs = 0;
  return drawn;
}

/** 回读文字请求：网格就是刚画上的那份（有待画内容时 drawAll 画完再回）。 */
export function answerReads(pane: Pane): void {
  for (const id of pane.reads.splice(0)) {
    post({ kind: "text", pane: pane.id, id, text: pane.renderer?.text() ?? "" });
  }
}

/**
 * 画一块单画布（SIGO-286）：先给画面上的窗格建场景（有新内容的、以及这一帧要画的），共用图集在这期间被清空过的
 * 再建一次；然后清成透明，按 layout 把要画的窗格画进各自的裁剪区，一次提交。不在 layout 里的窗格照常收内容、
 * 建场景（准备槽、后台标签），只是不画。layout 没变、画着的窗格也都没有新内容时（只有后台窗格在刷屏）不重画、
 * 不提交（SIGO-296）：画布上是同一幅画面，重画只白占 GPU 与合成。
 */
function drawSurface(
  surface: Surface,
  dirtyPanes: readonly Pane[],
  drawn: Drawn[],
  layoutChanged: boolean,
) {
  const target = surface.target;
  if (!target || surface.failed) return;
  const begin = performance.now();
  const placed = new Set(surface.placements.map((placement) => placement.pane));
  const repaint = layoutChanged || dirtyPanes.some((pane) => placed.has(pane.id));
  const members = [...panes.values()].filter(
    (pane) =>
      pane.surface === surface.id &&
      pane.renderer &&
      !pane.failed &&
      ((repaint && placed.has(pane.id)) || dirtyPanes.includes(pane)),
  );
  const prepared: Pane[] = [];
  for (const pane of members) {
    const renderer = pane.renderer;
    if (!renderer) continue;
    try {
      pullContent(pane, renderer);
      renderer.prepare();
      prepared.push(pane);
    } catch (error) {
      fail(pane, error);
    }
  }
  for (const pane of prepared) {
    try {
      if (pane.renderer?.glyphsStale()) pane.renderer.prepare();
    } catch (error) {
      fail(pane, error);
    }
  }
  if (!repaint) {
    const renderMs = performance.now() - begin;
    for (const pane of prepared) {
      if (pane.renderer && !pane.failed) drawn.push(drawnItem(pane, renderMs));
    }
    return;
  }
  try {
    if (!target.begin()) {
      // WebGL2 画布过期：下一帧再画。
      nextFrame(() => markSurfaceDirty(surface));
      return;
    }
    for (const placement of surface.placements) {
      const pane = panes.get(placement.pane);
      const renderer = pane?.renderer;
      if (!pane || !renderer || pane.failed || pane.surface !== surface.id) continue;
      target.drawPane(
        renderer,
        placement.x,
        placement.y,
        placement.width,
        placement.height,
        placement.originX,
        placement.originY,
      );
    }
    target.finish();
  } catch (error) {
    surface.failed = true;
    for (const pane of members) fail(pane, error);
    console.error(`单画布绘制失败：${messageOf(error)}`);
    return;
  }
  const renderMs = performance.now() - begin;
  for (const pane of prepared) {
    if (pane.renderer && !pane.failed) drawn.push(drawnItem(pane, renderMs));
  }
  post({ kind: "presented", surface: surface.id, seq: surface.seq, drawMs: renderMs });
}

/** 一个绘制批次：画全部有新内容的单画布，等 GPU 做完后逐个报耗时。 */
function drawAll() {
  scheduled = false;
  const begin = performance.now();
  lastDraw = begin;
  const drawn: Drawn[] = [];
  const onSurfaces = new Map<number, Pane[]>();
  const answered: Pane[] = [];
  for (const pane of panes.values()) {
    if (!pane.dirty) continue;
    pane.dirty = false;
    const list = onSurfaces.get(pane.surface) ?? [];
    list.push(pane);
    onSurfaces.set(pane.surface, list);
    answered.push(pane);
  }
  for (const surface of surfaces.values()) {
    const dirtyPanes = onSurfaces.get(surface.id) ?? [];
    if (!surface.dirty && !dirtyPanes.length) continue;
    const layoutChanged = surface.dirty;
    surface.dirty = false;
    drawSurface(surface, dirtyPanes, drawn, layoutChanged);
  }
  for (const pane of answered) answerReads(pane);
  if (!drawn.length) return;
  void settleBatch(drawn, begin);
}

/** 单画布布局变了：整块重画。 */
export function markSurfaceDirty(surface: Surface): void {
  surface.dirty = true;
  schedule();
}

/** 立刻画一个批次（单画布收到新布局：与 DOM 同帧重排，不等动画帧）。 */
export function drawNow(): void {
  drawAll();
}

async function settleBatch(drawn: readonly Drawn[], begin: number) {
  const shared = await sharedDevice()?.catch(() => undefined);
  // WebGPU 窗格共用一个设备，等一次就够；WebGL2 窗格按所在单画布的 GL 设备等（提交即同步，等待立即兑现）。
  // 设备中途丢失时等待会拒绝：这批窗格按 GPU 报错失败，不留一个永远等不到的回执。
  let lost: string | undefined;
  try {
    if (shared) await shared.gpuIdle();
    else await Promise.all(drawn.map(({ pane }) => pane.renderer?.gpuIdle() ?? Promise.resolve()));
  } catch (error) {
    lost = messageOf(error);
  }
  const gpuMs = performance.now() - begin;
  const deviceError = lost ?? shared?.takeError();
  for (const item of drawn) {
    const { pane } = item;
    if (!panes.has(pane.id)) continue;
    const error = deviceError ?? (shared ? undefined : pane.renderer?.takeError());
    if (error) {
      fail(pane, new Error(`GPU 报错：${error}`));
      continue;
    }
    if (!pane.report) continue;
    post({
      kind: "rendered",
      pane: pane.id,
      seq: item.seq,
      screen: item.screen,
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
